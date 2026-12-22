import { IsBoolean, IsOptional } from 'class-validator';

/**
 * Lo único configurable desde la pantalla. La conexión con el ERP (URL y clave) se toma de las
 * variables de entorno ERP_BASE_URL y ERP_SYNC_API_KEY.
 */
export class UpdateErpConfigDto {
  /** Sincronización automática diaria a las 00:00 (conserva el nombre histórico de la columna). */
  @IsBoolean()
  @IsOptional()
  autoSyncMonthly?: boolean;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
