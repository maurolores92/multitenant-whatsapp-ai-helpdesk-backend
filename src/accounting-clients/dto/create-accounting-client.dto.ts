import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateAccountingClientDto {
  @IsString()
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @MaxLength(150)
  name: string;

  /** Se normaliza a formato WhatsApp (+549...) */
  @IsString()
  @IsNotEmpty({ message: 'El teléfono es obligatorio' })
  @MaxLength(30)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
