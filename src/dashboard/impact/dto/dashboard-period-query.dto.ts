import { IsIn, IsOptional, Matches } from 'class-validator';
import { DASHBOARD_PERIODS } from '../../dashboard-period';
import type { DashboardPeriodKey } from '../../dashboard-period';

const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Período de los dashboards: este mes, mes anterior, últimos 30 días o un rango (aaaa-mm-dd). */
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
}
