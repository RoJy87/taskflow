import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { User } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { AppException } from '../common/errors/app-exception';
import { MailService } from '../mail/mail.service';
import { hashPassword, passwordProblem, verifyPassword } from './password.util';
import { hashToken, SessionMeta, TokenService } from './token.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/auth.dto';

const DUMMY_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.4J4Yq2p1LqG0n4G1xY2jB3l4i5s6v7W';
const MAX_FAILED_LOGINS = 10;
const LOCKOUT_SECONDS = 15 * 60;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  timezone: string;
  locale: string;
  createdAt: string;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    timezone: user.timezone,
    locale: user.locale,
    createdAt: user.createdAt.toISOString(),
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly redis: RedisService,
  ) {}

  async register(dto: RegisterDto, meta: SessionMeta): Promise<{ tokens: Awaited<ReturnType<TokenService['issue']>>; user: PublicUser }> {
    const email = dto.email.trim().toLowerCase();
    const problem = passwordProblem(dto.password);
    if (problem) throw AppException.badRequest(problem);

    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) throw AppException.conflict('Email is already registered');

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        passwordHash: await hashPassword(dto.password),
      },
    });

    const tokens = await this.tokens.issue(user, meta);
    return { tokens, user: toPublicUser(user) };
  }

  async login(dto: LoginDto, meta: SessionMeta): Promise<{ tokens: Awaited<ReturnType<TokenService['issue']>>; user: PublicUser }> {
    const email = dto.email.trim().toLowerCase();
    const lockKey = `loginfail:${email}`;
    const failed = Number((await this.redis.client.get(lockKey).catch(() => null)) ?? 0);
    if (failed >= MAX_FAILED_LOGINS) {
      throw new AppException(
        'RATE_LIMITED',
        'Too many failed sign-in attempts. Try again in 15 minutes.',
        { retryAfter: LOCKOUT_SECONDS },
      );
    }

    const user = await this.prisma.user.findUnique({ where: { email } });
    const valid = user ? await verifyPassword(dto.password, user.passwordHash) : await verifyPassword(dto.password, DUMMY_HASH);

    if (!user || !valid) {
      const count = await this.redis.client.incr(lockKey).catch(() => 0);
      if (count === 1) await this.redis.client.expire(lockKey, LOCKOUT_SECONDS).catch(() => undefined);
      throw new AppException('INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!user.isActive) throw new AppException('FORBIDDEN', 'Account is disabled');

    await this.redis.client.del(lockKey).catch(() => undefined);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const tokens = await this.tokens.issue(user, meta);
    return { tokens, user: toPublicUser(user) };
  }

  async refresh(rawRefresh: string, meta: SessionMeta): Promise<{ tokens: Awaited<ReturnType<TokenService['issue']>>; user: PublicUser }> {
    const { tokens, userId } = await this.tokens.rotate(rawRefresh, meta);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return { tokens, user: toPublicUser(user) };
  }

  async logout(sessionId: string | null, rawRefresh?: string): Promise<void> {
    if (sessionId) await this.tokens.revokeSession(sessionId);
    if (rawRefresh) await this.tokens.revokeByRefreshToken(rawRefresh);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.tokens.revokeAllForUser(userId);
  }

  /**
   * Всегда 204, даже если email не найден — иначе эндпоинт превращается в
   * оракул для проверки существования аккаунтов.
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return;

    await this.prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    const raw = randomBytes(32).toString('base64url');
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(raw),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',')[0];
    await this.mail.sendPasswordReset(user.email, user.name, `${webOrigin}/reset-password?token=${raw}`);
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const problem = passwordProblem(dto.password);
    if (problem) throw AppException.badRequest(problem);

    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashToken(dto.token) },
      include: { user: true },
    });
    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      throw new AppException('BAD_REQUEST', 'Reset link is invalid or has expired');
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash: await hashPassword(dto.password) },
      }),
      this.prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    ]);
    await this.tokens.revokeAllForUser(record.userId);
  }

  async changePassword(userId: string, dto: ChangePasswordDto, keepSessionId: string | null): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const valid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) throw new AppException('INVALID_CREDENTIALS', 'Current password is incorrect');

    const problem = passwordProblem(dto.newPassword);
    if (problem) throw AppException.badRequest(problem);
    if (dto.currentPassword === dto.newPassword) {
      throw AppException.badRequest('New password must be different from the current one');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hashPassword(dto.newPassword) },
    });

    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
      select: { id: true },
    });
    await this.prisma.session.updateMany({
      where: { id: { in: sessions.map((s) => s.id) } },
      data: { revokedAt: new Date() },
    });
    await Promise.all(
      sessions.map((s) =>
        this.redis.client.set(`session:valid:${s.id}`, '0', 'EX', 900).catch(() => undefined),
      ),
    );
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<PublicUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl || null } : {}),
        ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
        ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
      },
    });
    return toPublicUser(user);
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw AppException.notFound('User');
    return toPublicUser(user);
  }

  async listSessions(userId: string, currentSessionId: string | null) {
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, userAgent: true, ip: true, createdAt: true, lastUsedAt: true },
    });
    return sessions.map((s) => ({
      ...s,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      current: s.id === currentSessionId,
    }));
  }
}
