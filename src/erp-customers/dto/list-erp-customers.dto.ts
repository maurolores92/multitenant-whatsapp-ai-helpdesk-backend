import { ErpContractKind } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListErpCustomersDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  /** Busca por nombre, razón social, código de cliente, CUIT o teléfono */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** erp = clientes del ERP (con código); whatsapp = contactos no registrados (TyM sin código) */
  @IsOptional()
  @IsIn(['erp', 'whatsapp'])
  origin?: 'erp' | 'whatsapp';

  /** Clientes con al menos un equipo de esta clase de contrato */
  @IsOptional()
  @IsEnum(ErpContractKind)
  contractKind?: ErpContractKind;
}
