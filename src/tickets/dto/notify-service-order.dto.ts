import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class NotifyServiceOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  serviceOrderNumber: string;

  @IsString()
  @IsOptional()
  @MaxLength(4096)
  customMessage?: string;
}
