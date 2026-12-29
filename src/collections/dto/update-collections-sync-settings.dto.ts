import { IsBoolean, IsOptional, Matches } from 'class-validator';

/** Configuración de la sincronización automática de estados de cuenta. */
export class UpdateCollectionsSyncSettingsDto {
  @IsBoolean({ message: 'Indicá si la sincronización automática está activa' })
  @IsOptional()
  autoSyncEnabled?: boolean;

  /** Hora argentina de la corrida diaria, "HH:mm" */
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'La hora debe tener el formato HH:mm (por ejemplo 00:30)',
  })
  @IsOptional()
  syncTime?: string;
}
