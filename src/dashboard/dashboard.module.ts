import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { TechnicalDashboardService } from './technical/technical-dashboard.service';
import { AccountingDashboardService } from './accounting/accounting-dashboard.service';
import { AiImpactService } from './impact/ai-impact.service';
import { AiSavingsSettingsService } from './impact/ai-savings-settings.service';
import { TechnicalPerformanceService } from './technical/technical-performance.service';
import { AccountingPagesService } from './accounting/accounting-pages.service';
import { AccountingReportService } from './accounting/accounting-report.service';
import { CollectionsDashboardService } from './collections/collections-dashboard.service';

/** Dashboards de solo lectura, uno por módulo: impacto de la IA, rendimiento y páginas impresas. */
@Module({
  controllers: [DashboardController],
  providers: [
    TechnicalDashboardService,
    AccountingDashboardService,
    AiImpactService,
    AiSavingsSettingsService,
    TechnicalPerformanceService,
    AccountingPagesService,
    AccountingReportService,
    CollectionsDashboardService,
  ],
})
export class DashboardModule {}
