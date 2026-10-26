import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { ASSIGNABLE_ROLES, OrgRole } from '@taskflow/shared';

export class CreateOrganizationDto {
  /** Название организации. */
  @IsString()
  @Length(2, 80)
  name: string;
}

export class UpdateOrganizationDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  name?: string;

  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
}

export class DeleteOrganizationDto {
  /** Для подтверждения нужно ввести slug организации. */
  @IsString()
  @MaxLength(80)
  confirmSlug: string;
}

export class InviteMemberDto {
  /** Если не указан — создаётся ссылка-приглашение без привязки к email. */
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsIn(ASSIGNABLE_ROLES, { message: 'role must be one of ADMIN, MEMBER, VIEWER' })
  role?: OrgRole;
}

export class UpdateMemberRoleDto {
  @IsIn(ASSIGNABLE_ROLES, { message: 'role must be one of ADMIN, MEMBER, VIEWER' })
  role: OrgRole;
}

export class TransferOwnershipDto {
  /** Новый владелец должен быть участником организации. */
  @IsString()
  userId: string;

  @IsOptional()
  @IsBoolean()
  demoteSelfToAdmin?: boolean;
}
