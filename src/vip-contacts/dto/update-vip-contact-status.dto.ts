import { IsBoolean } from 'class-validator';

/** Activo: la IA no le responde. Inactivo: la IA vuelve a responderle normalmente. */
export class UpdateVipContactStatusDto {
  @IsBoolean()
  isActive: boolean;
}
