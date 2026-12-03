import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** Edición manual de datos de contacto. Los contadores de envíos y respuestas los maneja el sistema. */
export class UpdateAccountingClientDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'El nombre no puede quedar vacío' })
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'El teléfono no puede quedar vacío' })
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
