import { IsString, IsNotEmpty, IsEmail, MinLength, IsEnum, IsIn, IsOptional, IsArray } from 'class-validator';
import { AgentArea, Role } from '@prisma/client';
import { ASSIGNABLE_ROLES } from '../../auth/area-access.helper';

export class CreateUserDto {
  @IsString()
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  name: string;

  @IsEmail({}, { message: 'El correo electrónico no es válido' })
  email: string;

  @IsString()
  @MinLength(6, { message: 'La contraseña debe tener al menos 6 caracteres' })
  password: string;

  @IsIn(ASSIGNABLE_ROLES, { message: 'El rol especificado no es válido' })
  role: Role;

  @IsString()
  @IsOptional()
  tenantId?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  permissions?: string[];

  /** Módulos del operador. Se ignora para ADMIN / SUPER_ADMIN (acceden a todos). */
  @IsArray()
  @IsEnum(AgentArea, { each: true, message: 'El módulo especificado no es válido' })
  @IsOptional()
  areas?: AgentArea[];
}
