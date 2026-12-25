import { IsInt, IsObject, Matches, Max, Min } from 'class-validator';

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export class UpdateAiSavingsSettingsDto {
  /** Costo por hora de un operador, en pesos (0: no se muestra el ahorro en pesos) */
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  hourlyCost: number;

  /** Minutos por tarea: { "TS_AI_RESOLVED_CHAT": 8, ... } */
  @IsObject()
  taskMinutes: Record<string, unknown>;

  /** Inicio del horario laboral, hora argentina (HH:mm) */
  @Matches(TIME_OF_DAY, { message: 'El inicio debe ser HH:mm' })
  workStart: string;

  /** Fin del horario laboral, hora argentina (HH:mm) */
  @Matches(TIME_OF_DAY, { message: 'El fin debe ser HH:mm' })
  workEnd: string;
}
