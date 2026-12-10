import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ACCOUNTING_CLIENT_SORT_FIELDS = [
  'name',
  'aiMessageCount',
  'unansweredCount',
  'lastAiMessageAt',
  'lastReplyAt',
  'createdAt',
] as const;
export type AccountingClientSortField =
  (typeof ACCOUNTING_CLIENT_SORT_FIELDS)[number];

export class ListAccountingClientsDto {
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

  /** Busca por nombre o teléfono */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Filtro "Respondió" */
  @IsOptional()
  @IsIn(['yes', 'no'])
  replied?: 'yes' | 'no';

  /** Filtro de estado: activos reciben los envíos mensuales; dados de baja pidieron no recibirlos */
  @IsOptional()
  @IsIn(['active', 'inactive', 'opted_out'])
  status?: 'active' | 'inactive' | 'opted_out';

  @IsOptional()
  @IsIn(ACCOUNTING_CLIENT_SORT_FIELDS)
  sortBy?: AccountingClientSortField;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}
