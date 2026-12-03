import { IsString, IsOptional, IsEmail, IsEnum, IsIn, IsBoolean, IsArray } from 'class-validator';
import { AgentArea, Role } from '@prisma/client';
import { ASSIGNABLE_ROLES } from '../../auth/area-access.helper';

export class UpdateUserDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido' })
  @IsOptional()
  email?: string;

  @IsIn(ASSIGNABLE_ROLES, { message: 'El rol especificado no es válido' })
  @IsOptional()
  role?: Role;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  permissions?: string[];

  /** Módulos del operador. Se ignora para ADMIN / SUPER_ADMIN (acceden a todos). */
  @IsArray()
  @IsEnum(AgentArea, { each: true, message: 'El módulo especificado no es válido' })
  @IsOptional()
  areas?: AgentArea[];

  @IsBoolean()
  @IsOptional()
  useCustomPermissions?: boolean;
}
