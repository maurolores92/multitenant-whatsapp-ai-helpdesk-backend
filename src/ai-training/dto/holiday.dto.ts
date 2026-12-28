import {
  IsDateString,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateHolidayDto {
  /** "aaaa-mm-dd" */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha no es válida' })
  @IsDateString({ strict: true }, { message: 'La fecha no es válida' })
  date: string;

  @IsString()
  @IsNotEmpty({ message: 'El nombre del feriado es obligatorio' })
  @MaxLength(80)
  name: string;
}
