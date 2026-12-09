import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class EmbeddedSignupDto {
  @IsString()
  @IsNotEmpty({ message: 'El código de autorización de Meta es obligatorio' })
  code: string;

  @IsOptional()
  @IsString()
  wabaId?: string;

  @IsOptional()
  @IsString()
  phoneNumberId?: string;

  @IsOptional()
  @IsString()
  whatsappPhone?: string;

  @IsOptional()
  @IsString()
  redirectUri?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  redirectUriCandidates?: string[];
}
