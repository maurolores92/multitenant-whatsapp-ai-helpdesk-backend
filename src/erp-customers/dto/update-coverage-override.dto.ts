import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Excepción de cobertura de un equipo. En cada ítem: true = incluye, false = no incluye,
 * null u omitido = según el ERP. Con los tres en null se borra la excepción.
 */
export class UpdateCoverageOverrideDto {
  @IsOptional()
  @IsBoolean()
  includesTechnicalService?: boolean | null;

  @IsOptional()
  @IsBoolean()
  includesParts?: boolean | null;

  @IsOptional()
  @IsBoolean()
  includesToner?: boolean | null;

  /** Motivo de la excepción (opcional). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}
