import { Matches } from 'class-validator';
import { MONTH_KEY } from '../../impact/dto/dashboard-period-query.dto';

/** Mes del informe de Contadores. */
export class AccountingReportQueryDto {
  @Matches(MONTH_KEY, { message: 'El mes debe ser aaaa-mm' })
  month!: string;
}
