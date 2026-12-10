import { IsBoolean } from 'class-validator';

/** Registra que el cliente pidió la baja (true) o que volvió a darse de alta (false). */
export class UpdateAccountingClientOptOutDto {
  @IsBoolean()
  optedOut: boolean;
}
