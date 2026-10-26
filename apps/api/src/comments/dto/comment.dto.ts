import { IsInt, IsOptional, IsString, MaxLength, Min, Length } from 'class-validator';

export class CreateCommentDto {
  /** Markdown; упоминания — @localpart или @email. */
  @IsString()
  @Length(1, 20_000)
  body: string;
}

export class UpdateCommentDto {
  /** Ожидаемая версия комментария (optimistic locking). */
  @IsInt()
  @Min(1)
  version: number;

  @IsString()
  @Length(1, 20_000)
  body: string;
}

export class CommentListQuery {
  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  pageSize?: string;
}
