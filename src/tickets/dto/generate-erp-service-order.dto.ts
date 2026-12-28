import { IsOptional, IsString, MaxLength } from 'class-validator';

export class GenerateErpServiceOrderDto {
  /** Observaciones que revisó el operador; vacío = el ERP las arma con el reclamo. */
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  note?: string;
}
