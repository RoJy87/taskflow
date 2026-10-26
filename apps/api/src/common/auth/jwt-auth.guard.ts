import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AppException } from '../errors/app-exception';
import { AuthUser, IS_PUBLIC_KEY, ScopedRequest } from './auth.decorators';
import { requestContext } from '../logging/request-context';

interface AccessTokenPayload {
  sub: string;
  email: string;
  sid: string;
  jti: string;
  typ: 'access';
}

/**
 * Аутентификация: JWT access-токен (короткий TTL) или personal access token
 * (префикс tf_). Проверяется на каждом не-@Public эндпоинте.
 *
 * Отзыв access-токена: при logout/password change jti попадает в Redis-denylist
 * на остаток срока жизни. Если Redis недоступен — доступ не блокируется
 * (availability > идеальной мгновенности отзыва), refresh-токен при этом уже отозван.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<ScopedRequest>();
    const header = request.headers.authorization;
    if (!header || typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new AppException('UNAUTHORIZED', 'Missing bearer token');
    }
    const token = header.slice(7).trim();
    if (!token) throw new AppException('UNAUTHORIZED', 'Missing bearer token');

    const user = token.startsWith('tf_')
      ? await this.authenticateApiToken(token)
      : await this.authenticateJwt(token);

    // API-токены со scope "read" не могут менять данные (роль в организации при этом
    // всё равно проверяется отдельно — токен не повышает права).
    if (
      user.viaApiToken &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      !user.scopes.includes('write')
    ) {
      throw new AppException('FORBIDDEN', 'This API token is read-only');
    }

    request.user = user;
    const ctx = requestContext.getStore();
    if (ctx) ctx.userId = user.id;
    return true;
  }

  private async authenticateJwt(token: string): Promise<AuthUser> {
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: process.env.JWT_ACCESS_SECRET,
      });
    } catch (error) {
      const name = (error as Error).name;
      if (name === 'TokenExpiredError') {
        throw new AppException('TOKEN_EXPIRED', 'Access token expired');
      }
      throw new AppException('UNAUTHORIZED', 'Invalid access token');
    }
    if (payload.typ !== 'access') throw new AppException('UNAUTHORIZED', 'Invalid token type');

    const revoked = await this.safeRedis(async () =>
      this.redis.client.get(`session:valid:${payload.sid}`),
    );
    if (revoked === '0') throw new AppException('UNAUTHORIZED', 'Session has been revoked');

    return {
      id: payload.sub,
      email: payload.email,
      sessionId: payload.sid,
      tokenId: null,
      scopes: ['read', 'write'],
      viaApiToken: false,
    };
  }

  private async authenticateApiToken(rawToken: string): Promise<AuthUser> {
    const hash = createHash('sha256').update(rawToken).digest('hex');
    const cacheKey = `apitoken:${hash}`;

    type Cached = { userId: string; email: string; id: string; scopes: string[]; revoked: boolean };
    let cached = await this.safeRedis(async () => this.redis.getJson<Cached>(cacheKey));

    if (!cached) {
      const record = await this.prisma.apiToken.findUnique({
        where: { tokenHash: hash },
        include: { user: { select: { id: true, email: true, isActive: true } } },
      });
      if (!record) throw new AppException('UNAUTHORIZED', 'Invalid API token');
      cached = {
        id: record.id,
        userId: record.userId,
        email: record.user.email,
        scopes: record.scopes,
        revoked:
          record.revokedAt !== null ||
          (record.expiresAt !== null && record.expiresAt.getTime() < Date.now()) ||
          !record.user.isActive,
      };
      await this.safeRedis(async () => this.redis.setJson(cacheKey, cached, 60));
    }

    if (cached.revoked) throw new AppException('UNAUTHORIZED', 'API token is revoked or expired');

    // Обновляем lastUsedAt не чаще раза в минуту — не бьём по БД на каждый запрос
    const throttleKey = `apitoken:used:${cached.id}`;
    const first = await this.safeRedis(async () => this.redis.client.set(throttleKey, '1', 'EX', 60, 'NX'));
    if (first === 'OK') {
      await this.prisma.apiToken
        .update({ where: { id: cached.id }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined);
    }

    return {
      id: cached.userId,
      email: cached.email,
      sessionId: null,
      tokenId: cached.id,
      scopes: cached.scopes,
      viaApiToken: true,
    };
  }

  private async safeRedis<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch {
      return null;
    }
  }
}
