import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { TechnicalDashboardService } from './technical/technical-dashboard.service';
import { AccountingDashboardService } from './accounting/accounting-dashboard.service';
import { AiImpactService } from './impact/ai-impact.service';
import { AiSavingsSettingsService } from './impact/ai-savings-settings.service';

/** Dashboards de solo lectura, uno por módulo, y el impacto (horas ahorradas) de la IA. */
@Module({
  controllers: [DashboardController],
  providers: [
    TechnicalDashboardService,
    AccountingDashboardService,
    AiImpactService,
    AiSavingsSettingsService,
  ],
})
export class DashboardModule {}
