import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public, AuthUser, CurrentUser, ScopedRequest } from '../common/auth/auth.decorators';
import { AppException } from '../common/errors/app-exception';
import { RateLimit, RateLimitGuard } from '../common/access/rate-limit.guard';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/auth.dto';

const REFRESH_COOKIE = 'tf_refresh';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
  ) {}

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 10, windowSec: 3600, message: 'Слишком много попыток регистрации. Попробуйте позже.' })
  @Post('register')
  @ApiOperation({ summary: 'Регистрация нового пользователя' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.register(dto, metaOf(req));
    this.setRefreshCookie(res, result.tokens.refreshToken);
    return {
      accessToken: result.tokens.accessToken,
      expiresIn: result.tokens.expiresIn,
      user: result.user,
    };
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({
    points: 20,
    windowSec: 300,
    keyBy: 'ip+email',
    message: 'Слишком много попыток входа. Попробуйте через 5 минут.',
  })
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Вход по email и паролю' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(dto, metaOf(req));
    this.setRefreshCookie(res, result.tokens.refreshToken);
    return {
      accessToken: result.tokens.accessToken,
      expiresIn: result.tokens.expiresIn,
      user: result.user,
    };
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 120, windowSec: 60 })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Обновление access-токена (ротация refresh-токена)' })
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const fromCookie = (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? null;
    if (fromCookie) assertAllowedOrigin(req);

    const raw = dto.refreshToken ?? fromCookie;
    if (!raw) throw new UnauthorizedException('Refresh token is missing');

    try {
      const result = await this.auth.refresh(raw, metaOf(req));
      this.setRefreshCookie(res, result.tokens.refreshToken);
      return {
        accessToken: result.tokens.accessToken,
        expiresIn: result.tokens.expiresIn,
        user: result.user,
      };
    } catch (error) {
      this.clearRefreshCookie(res);
      throw error;
    }
  }

  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 30, windowSec: 60 })
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Выход: отзыв текущей сессии' })
  async logout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const cookie = (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? undefined;
    await this.auth.logout(user.sessionId, cookie);
    this.clearRefreshCookie(res);
  }

  @Post('logout-all')
  @HttpCode(204)
  @ApiOperation({ summary: 'Выход на всех устройствах' })
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutAll(user.id);
    this.clearRefreshCookie(res);
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 5, windowSec: 900, message: 'Слишком много запросов на сброс пароля.' })
  @Post('forgot-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Запрос ссылки на сброс пароля (письмо в Mailpit)' })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<void> {
    await this.auth.forgotPassword(dto);
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 10, windowSec: 3600 })
  @Post('reset-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Установка нового пароля по токену из письма' })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.auth.resetPassword(dto);
  }

  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 10, windowSec: 3600 })
  @Post('change-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Смена пароля (остальные сессии отзываются)' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.auth.changePassword(user.id, dto, user.sessionId);
  }

  private setRefreshCookie(res: Response, token: string): void {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      path: '/api/v1/auth',
      maxAge: this.tokens.refreshCookieMaxAge * 1000,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  }
}

function metaOf(req: Request): { userAgent: string | null; ip: string | null } {
  return { userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null };
}

/** CSRF-защита refresh-эндпоинта: cookie отправляется браузером автоматически,
 *  поэтому принимаем её только с разрешённого Origin (SameSite=Lax — второй слой). */
function assertAllowedOrigin(req: Request): void {
  const origin = req.headers.origin;
  if (!origin) return; // не браузер (curl, мобильный клиент) — cookie не подделать
  const allowed = (process.env.WEB_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (!allowed.includes(origin)) {
    throw new AppException('FORBIDDEN', 'Origin is not allowed');
  }
}
