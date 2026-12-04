import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateVipContactDto {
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
}
