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

  /**
   * Clientes del ERP con equipos (por defecto) o sin ninguno ("Sin contrato" en la pantalla). Los que
   * ya no tienen equipos solo aparecen al pedir `without`. No aplica a los contactos de WhatsApp.
   */
  @IsOptional()
  @IsIn(['with', 'without'])
  equipment?: 'with' | 'without';

  /** Clientes con al menos un equipo de esta clase de contrato */
  @IsOptional()
  @IsEnum(ErpContractKind)
  contractKind?: ErpContractKind;

  /** Clientes con al menos un equipo de este tipo de contrato del ERP (nombre exacto, ej. "CLIENTE ABONADO 2") */
  @IsOptional()
  @IsString()
  @MaxLength(150)
  contractType?: string;
}
