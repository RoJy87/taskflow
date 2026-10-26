import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { RedisService } from '../common/redis/redis.service';
import { CreateApiTokenDto } from './dto/token.dto';

@Injectable()
export class TokensService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async list(userId: string) {
    const tokens = await this.prisma.apiToken.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
    return tokens.map((token) => ({
      ...token,
      lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
      expiresAt: token.expiresAt?.toISOString() ?? null,
      revokedAt: token.revokedAt?.toISOString() ?? null,
      createdAt: token.createdAt.toISOString(),
    }));
  }

  async create(userId: string, dto: CreateApiTokenDto) {
    const scopes = dto.scopes?.length ? dto.scopes : ['read', 'write'];
    const raw = `tf_${randomBytes(24).toString('hex')}`;
    const token = await this.prisma.apiToken.create({
      data: {
        userId,
        name: dto.name.trim(),
        tokenHash: createHash('sha256').update(raw).digest('hex'),
        prefix: raw.slice(0, 10),
        scopes,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
      select: { id: true, name: true, prefix: true, scopes: true, expiresAt: true, createdAt: true },
    });
    return {
      ...token,
      token: raw,
      expiresAt: token.expiresAt?.toISOString() ?? null,
      createdAt: token.createdAt.toISOString(),
      warning: 'Store this token now — it will not be shown again.',
    };
  }

  async revoke(userId: string, tokenId: string): Promise<void> {
    const token = await this.prisma.apiToken.findFirst({ where: { id: tokenId, userId } });
    if (!token) throw AppException.notFound('Token');
    await this.prisma.apiToken.update({ where: { id: tokenId }, data: { revokedAt: new Date() } });
    await this.redis.client.del(`apitoken:${token.tokenHash}`).catch(() => undefined);
  }
}
