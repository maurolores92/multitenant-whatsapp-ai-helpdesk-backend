import { IsIn, IsOptional, Matches } from 'class-validator';
import { DASHBOARD_PERIODS } from '../../dashboard-period';
import type { DashboardPeriodKey } from '../../dashboard-period';

const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Período de los dashboards: este mes, mes anterior, últimos 30 días, un rango (aaaa-mm-dd)
 * o un mes calendario (aaaa-mm, para el informe mensual).
 */
export class DashboardPeriodQueryDto {
  @IsOptional()
  @IsIn(DASHBOARD_PERIODS)
  period?: DashboardPeriodKey;

  @IsOptional()
  @Matches(DAY_KEY, { message: 'La fecha "desde" debe ser aaaa-mm-dd' })
  from?: string;

  @IsOptional()
  @Matches(DAY_KEY, { message: 'La fecha "hasta" debe ser aaaa-mm-dd' })
  to?: string;

  @IsOptional()
  @Matches(MONTH_KEY, { message: 'El mes debe ser aaaa-mm' })
  month?: string;
}
