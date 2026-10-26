import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import { AppException, ErrorCode } from './app-exception';
import { requestContext } from '../logging/request-context';

/**
 * Единый формат ошибки:
 * { error: { code, message, details?, requestId, timestamp } }
 * Никакие внутренние детали (стек, SQL) наружу не уходят.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = requestContext.getStore()?.requestId ?? '-';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL';
    let message = 'Internal server error';
    let details: unknown;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      const payload = exception.getResponse() as { code: ErrorCode; message: string; details?: unknown };
      code = payload.code;
      message = payload.message;
      details = payload.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        message = payload;
        code = mapStatusToCode(status);
      } else {
        const body = payload as Record<string, unknown>;
        message = Array.isArray(body.message)
          ? (body.message as string[]).join('; ')
          : String(body.message ?? exception.message);
        details = body.details ?? (Array.isArray(body.message) ? body.message : undefined);
        code = (body.code as ErrorCode) ?? mapStatusToCode(status);
        if (code === 'INTERNAL' && status < 500) code = mapStatusToCode(status);
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      ({ status, code, message, details } = mapPrismaError(exception));
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      code = 'VALIDATION_ERROR';
      message = 'Invalid query parameters';
    } else if (isMulterLimitError(exception)) {
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'File is too large';
    }

    if (status >= 500) {
      const stack = exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`[${requestId}] ${request.method} ${request.url} -> ${status}`, stack);
      if (process.env.NODE_ENV === 'production') message = 'Internal server error';
    } else {
      this.logger.warn(
        `[${requestId}] ${request.method} ${request.url} -> ${status} ${code}: ${message}`,
      );
    }

    response.status(status).json({
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
        requestId,
        timestamp: new Date().toISOString(),
      },
    });
  }
}

function mapStatusToCode(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 415:
      return 'UNSUPPORTED_MEDIA_TYPE';
    case 422:
      return 'VALIDATION_ERROR';
    case 429:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL' : 'BAD_REQUEST';
  }
}

function mapPrismaError(error: Prisma.PrismaClientKnownRequestError): {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
} {
  switch (error.code) {
    case 'P2002':
      return {
        status: HttpStatus.CONFLICT,
        code: 'CONFLICT',
        message: 'A record with these values already exists',
        details: { fields: error.meta?.target },
      };
    case 'P2025':
      return { status: HttpStatus.NOT_FOUND, code: 'NOT_FOUND', message: 'Record not found' };
    case 'P2003':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'BAD_REQUEST',
        message: 'Related record does not exist',
        details: { field: error.meta?.field_name },
      };
    case 'P2014':
      return {
        status: HttpStatus.CONFLICT,
        code: 'CONFLICT',
        message: 'This change would break a required relation',
      };
    default:
      return { status: HttpStatus.INTERNAL_SERVER_ERROR, code: 'INTERNAL', message: 'Database error' };
  }
}

function isMulterLimitError(exception: unknown): boolean {
  return (
    typeof exception === 'object' &&
    exception !== null &&
    (exception as { code?: string }).code === 'LIMIT_FILE_SIZE'
  );
}
