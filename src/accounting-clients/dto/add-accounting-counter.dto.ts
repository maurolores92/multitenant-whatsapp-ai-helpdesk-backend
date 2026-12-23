import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

/** Contador de páginas cargado por un operador (ej. el cliente mandó una foto del display). */
export class AddAccountingCounterDto {
  @Type(() => Number)
  @IsInt({ message: 'El contador debe ser un número entero' })
  @Min(0)
  @Max(999_999_999, { message: 'El contador puede tener hasta 9 cifras' })
  value: number;
}
