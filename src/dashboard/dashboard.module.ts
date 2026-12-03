import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { TechnicalDashboardService } from './technical/technical-dashboard.service';
import { AccountingDashboardService } from './accounting/accounting-dashboard.service';

/** Dashboards de solo lectura, uno por módulo. */
@Module({
  controllers: [DashboardController],
  providers: [TechnicalDashboardService, AccountingDashboardService],
})
export class DashboardModule {}
