import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class PaginationQuery {
  /** Номер страницы, начиная с 1. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  /** Размер страницы (максимум 100). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;
}

export function pageArgs(page = 1, pageSize = 25): { skip: number; take: number; page: number } {
  const safePage = Math.max(1, page);
  const take = Math.min(Math.max(1, pageSize), 100);
  return { skip: (safePage - 1) * take, take, page: safePage };
}

export function paginated<T>(items: T[], total: number, page: number, pageSize: number) {
  const take = Math.min(Math.max(1, pageSize), 100);
  return { items, total, page: Math.max(1, page), pageSize: take, hasMore: Math.max(1, page) * take < total };
}
