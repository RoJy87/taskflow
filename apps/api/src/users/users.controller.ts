import { Controller, Get, Delete, Patch, Body, Param, Req, HttpCode } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/auth/auth.decorators';
import { AuthService } from '../auth/auth.service';
import { UpdateProfileDto } from '../auth/dto/auth.dto';
import { PrismaService } from '../common/prisma/prisma.service';
import { TokenService } from '../auth/token.service';
import { AppException } from '../common/errors/app-exception';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Текущий пользователь' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Обновить профиль' })
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.auth.updateProfile(user.id, dto);
  }

  @Get('me/organizations')
  @ApiOperation({ summary: 'Организации, в которых состоит пользователь' })
  async organizations(@CurrentUser() user: AuthUser) {
    const memberships = await this.prisma.orgMember.findMany({
      where: { userId: user.id },
      include: { org: { select: { id: true, name: true, slug: true, createdAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => ({
      id: m.org.id,
      name: m.org.name,
      slug: m.org.slug,
      role: m.role,
      memberCount: undefined,
      createdAt: m.org.createdAt.toISOString(),
    }));
  }

  @Get('me/sessions')
  @ApiOperation({ summary: 'Активные сессии пользователя' })
  sessions(@CurrentUser() user: AuthUser) {
    return this.auth.listSessions(user.id, user.sessionId);
  }

  @Delete('me/sessions/:sessionId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Отозвать конкретную сессию' })
  async revokeSession(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
  ): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { userId: true },
    });
    if (!session || session.userId !== user.id) throw AppException.notFound('Session');
    await this.tokens.revokeSession(sessionId);
  }
}
