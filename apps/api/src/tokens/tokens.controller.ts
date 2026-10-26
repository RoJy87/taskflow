import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/auth/auth.decorators';
import { TokensService } from './tokens.service';
import { CreateApiTokenDto } from './dto/token.dto';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('tokens')
export class TokensController {
  constructor(private readonly tokens: TokensService) {}

  @Get()
  @ApiOperation({ summary: 'Мои API-токены (без самих токенов)' })
  list(@CurrentUser() user: AuthUser) {
    return this.tokens.list(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Создать personal access token (значение возвращается один раз)' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateApiTokenDto) {
    return this.tokens.create(user.id, dto);
  }

  @Delete(':tokenId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Отозвать токен' })
  async revoke(@CurrentUser() user: AuthUser, @Param('tokenId') tokenId: string): Promise<void> {
    await this.tokens.revoke(user.id, tokenId);
  }
}
