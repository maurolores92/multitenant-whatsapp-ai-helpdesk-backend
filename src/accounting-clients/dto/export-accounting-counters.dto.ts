import { IsOptional, Matches } from 'class-validator';

export class ExportAccountingCountersDto {
  /** Mes a exportar (aaaa-mm). Vacío: el mes en curso */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'El mes debe ser aaaa-mm' })
  month?: string;
}
