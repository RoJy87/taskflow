import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import type { User } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { AppException } from '../common/errors/app-exception';

export interface SessionMeta {
  userAgent?: string | null;
  ip?: string | null;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionId: string;
}

const REFRESH_PREFIX = 'rt_';

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

@Injectable()
export class TokenService {
  private readonly accessTtl = Number(process.env.ACCESS_TOKEN_TTL ?? 900);
  private readonly refreshTtl = Number(process.env.REFRESH_TOKEN_TTL ?? 60 * 60 * 24 * 30);

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Выдаёт пару токенов. Refresh-токен — случайные 48 байт; в БД лежит только
   * SHA-256, поэтому утечка дампа не даёт возможности войти.
   */
  async issue(user: Pick<User, 'id' | 'email'>, meta: SessionMeta): Promise<IssuedTokens> {
    const refreshToken = REFRESH_PREFIX + randomBytes(48).toString('base64url');
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtl * 1000),
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        ip: meta.ip?.slice(0, 60) ?? null,
      },
      select: { id: true },
    });

    const accessToken = await this.signAccess(user, session.id);
    await this.enforceSessionLimit(user.id);
    return { accessToken, refreshToken, expiresIn: this.accessTtl, sessionId: session.id };
  }

  async signAccess(user: Pick<User, 'id' | 'email'>, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: user.id, email: user.email, sid: sessionId, jti: randomUUID(), typ: 'access' },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: this.accessTtl },
    );
  }

  /** Обновление с ротацией: старый refresh инвалидируется, выдаётся новый. */
  async rotate(rawRefresh: string, meta: SessionMeta): Promise<{ tokens: IssuedTokens; userId: string }> {
    const hash = hashToken(rawRefresh);
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: { select: { id: true, email: true, isActive: true } } },
    });
    if (!session) throw new AppException('UNAUTHORIZED', 'Invalid refresh token');

    if (session.revokedAt) {
      // Повторное использование уже отозванного токена — признак кражи.
      await this.revokeAllForUser(session.userId);
      throw new AppException('UNAUTHORIZED', 'Refresh token reuse detected; all sessions revoked');
    }
    if (session.expiresAt.getTime() < Date.now()) {
      throw new AppException('TOKEN_EXPIRED', 'Refresh token expired');
    }
    if (!session.user.isActive) throw new AppException('UNAUTHORIZED', 'Account is disabled');

    await this.prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date(), lastUsedAt: new Date() },
    });
    await this.redis.client.set(`session:valid:${session.id}`, '0', 'EX', this.accessTtl).catch(() => undefined);
    const tokens = await this.issue(session.user, meta);
    return { tokens, userId: session.user.id };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session
      .update({ where: { id: sessionId }, data: { revokedAt: new Date() } })
      .catch(() => undefined);
    await this.redis.client.set(`session:valid:${sessionId}`, '0', 'EX', this.accessTtl).catch(() => undefined);
  }

  async revokeByRefreshToken(rawRefresh: string): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hashToken(rawRefresh) },
      select: { id: true },
    });
    if (session) await this.revokeSession(session.id);
  }

  /** Отзывает все сессии пользователя (logout everywhere / смена пароля). */
  async revokeAllForUser(userId: string): Promise<void> {
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null },
      select: { id: true },
    });
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await Promise.all(
      sessions.map((s) =>
        this.redis.client.set(`session:valid:${s.id}`, '0', 'EX', this.accessTtl).catch(() => undefined),
      ),
    );
  }

  /** Не даём накопить сотни живых сессий: держим 10 самых свежих. */
  private async enforceSessionLimit(userId: string, keep = 10): Promise<void> {
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
      skip: keep,
    });
    if (!sessions.length) return;
    await this.prisma.session.updateMany({
      where: { id: { in: sessions.map((s) => s.id) } },
      data: { revokedAt: new Date() },
    });
  }

  get refreshCookieMaxAge(): number {
    return this.refreshTtl;
  }
}
