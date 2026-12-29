import { IsString, IsNotEmpty, IsOptional, IsBoolean, IsArray, ValidateNested, IsIn, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateAiExampleDto {
  @IsString()
  @IsNotEmpty()
  customerInput: string;

  @IsString()
  @IsNotEmpty()
  idealResponse: string;

  @IsString()
  @IsOptional()
  topic?: string;

  @IsBoolean()
  @IsOptional()
  isApproved?: boolean = true;
}

export class SimulateMessageItemDto {
  @IsIn(['user', 'bot'])
  sender: 'user' | 'bot';

  @IsString()
  @IsNotEmpty()
  text: string;

  @IsString()
  @IsOptional()
  timestamp?: string;

  @IsString()
  @IsOptional()
  imageDataUrl?: string;
}

export class SimulateAiDto {
  @IsString()
  @IsOptional()
  message?: string;

  @IsString()
  @IsOptional()
  imageBase64?: string;

  @IsString()
  @IsOptional()
  imageMimeType?: string;

  /** Probar como un contacto real, con sus casos previos (Soporte Técnico). */
  @IsString()
  @IsOptional()
  contactPhone?: string;

  /** Probar como un cliente con deuda, con su estado de cuenta (Cobranzas). Vacío: contacto no identificado. */
  @IsString()
  @IsOptional()
  @MaxLength(40)
  collectionClientCode?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SimulateMessageItemDto)
  @IsOptional()
  history?: SimulateMessageItemDto[];
}
