import { IsBoolean } from 'class-validator';

/** Habilita o desactiva los envíos mensuales al cliente. */
export class UpdateAccountingClientStatusDto {
  @IsBoolean()
  isActive: boolean;
}
