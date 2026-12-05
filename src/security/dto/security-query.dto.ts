import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsIP,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Query de `/security/access-logs` (mismo contrato que ERP y HelpScan). */
export class QueryAccessLogsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;

  @IsOptional()
  @IsString()
  onlyPublic?: string;

  @IsOptional()
  @IsString()
  statusGroup?: string;

  @IsOptional()
  @IsString()
  countryCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  /** Cursor del monitor: solo registros con id mayor, en orden ascendente. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sinceId?: number;

  /** Omite el resumen de 24 h (lecturas incrementales del monitor). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  skipSummary?: boolean;
}

export class QueryBridgeSummaryDto {
  @IsOptional()
  @IsString()
  onlyPublic?: string;
}

export class BlockIpDto {
  @IsIP()
  ipAddress: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  blockedBy?: string;

  /** Sin valor = bloqueo permanente. Máximo 90 días. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24 * 90)
  durationHours?: number;
}
