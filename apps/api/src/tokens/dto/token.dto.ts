import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsDateString, IsIn, IsOptional, IsString, Length } from 'class-validator';

export class CreateApiTokenDto {
  /** Название токена — чтобы понимать, где он используется. */
  @IsString()
  @Length(1, 80)
  name: string;

  /** read — только GET, write — полный доступ (права роли всё равно применяются). */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(2)
  @IsIn(['read', 'write'], { each: true })
  scopes?: string[];

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
