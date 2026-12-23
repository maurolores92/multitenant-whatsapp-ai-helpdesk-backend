import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AccountingClientsSummaryDto {
  /** Misma búsqueda del listado (nombre o teléfono) */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
