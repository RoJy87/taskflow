import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { Response } from 'express';
import { OrgGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, RequirePermission } from '../common/auth/auth.decorators';
import { CsvService } from './csv.service';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId')
@UseGuards(OrgGuard, PermissionsGuard)
export class CsvController {
  constructor(private readonly csv: CsvService) {}

  @Get('export/tasks.csv')
  @RequirePermission('export:read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'Экспорт задач в CSV (с учётом фильтров проекта)' })
  @ApiQuery({ name: 'projectId', required: false })
  async export(
    @Param('orgId') orgId: string,
    @Res() res: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<void> {
    const csv = await this.csv.exportTasks(
      orgId,
      typeof query.projectId === 'string' ? query.projectId : undefined,
      query,
    );
    const filename = `taskflow-tasks-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send('\uFEFF' + csv); // BOM, чтобы Excel корректно открыл UTF-8
  }

  @Post('import/tasks')
  @RequirePermission('import:write')
  @UseInterceptors(
    FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        projectId: { type: 'string' },
        dryRun: { type: 'boolean' },
      },
    },
  })
  @ApiOperation({ summary: 'Импорт задач из CSV (dryRun=true — только проверка)' })
  import(
    @Param('orgId') orgId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
    @Query('projectId') projectId?: string,
    @Query('dryRun') dryRun?: string,
  ) {
    if (!file) throw new BadRequestException('file is required');
    if (!projectId) throw new BadRequestException('projectId is required');
    return this.csv.importTasks(orgId, projectId, file.buffer, user.id, dryRun === 'true');
  }
}
