import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import type { DashboardUser } from './dashboard-access';
import { TechnicalDashboardService } from './technical/technical-dashboard.service';
import { AccountingDashboardService } from './accounting/accounting-dashboard.service';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { resolveDashboardRange } from './dashboard-period';
import { DashboardPeriodQueryDto } from './impact/dto/dashboard-period-query.dto';
import { UpdateAiSavingsSettingsDto } from './impact/dto/update-ai-savings-settings.dto';
import { AiImpactService } from './impact/ai-impact.service';
import { AiSavingsSettingsService } from './impact/ai-savings-settings.service';
import { TechnicalPerformanceService } from './technical/technical-performance.service';
import { AccountingPagesService } from './accounting/accounting-pages.service';
import { AccountingReportService } from './accounting/accounting-report.service';
import { AccountingReportQueryDto } from './accounting/dto/accounting-report-query.dto';
import { CollectionsDashboardService } from './collections/collections-dashboard.service';

/** Período pedido, o error si el rango personalizado no es válido. */
const requireRange = (query: DashboardPeriodQueryDto, now: Date) => {
  const range = resolveDashboardRange(query, now);
  if (!range) {
    throw new BadRequestException(
      'Elegí un rango válido: "desde" antes que "hasta" y de hasta un año',
    );
  }
  return range;
};

/**
 * Un dashboard por módulo. Cada uno exige tener el módulo asignado; dentro, cada sección
 * se incluye solo si el usuario tiene el permiso de lo que muestra (si no, llega en null).
 */
@Controller('dashboard')
@UseGuards(JwtAuthGuard, AreaGuard)
export class DashboardController {
  constructor(
    private readonly technicalDashboard: TechnicalDashboardService,
    private readonly accountingDashboard: AccountingDashboardService,
    private readonly impactService: AiImpactService,
    private readonly savingsSettings: AiSavingsSettingsService,
    private readonly technicalPerformance: TechnicalPerformanceService,
    private readonly accountingPages: AccountingPagesService,
    private readonly accountingReport: AccountingReportService,
    private readonly collectionsDashboard: CollectionsDashboardService,
  ) {}

  /** Horas (y pesos) ahorrados por la IA en cada módulo del usuario, con el período anterior para comparar. */
  @Get('impact')
  getImpact(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
    @Query() query: DashboardPeriodQueryDto,
  ) {
    const now = new Date();
    return this.impactService.getImpact(
      tenantId,
      user.areas ?? [],
      requireRange(query, now),
      now,
    );
  }

  /** Cómo se calcula el ahorro de la empresa: costo por hora, minutos por tarea y horario laboral. */
  @Get('savings-settings')
  @UseGuards(SuperAdminGuard)
  getSavingsSettings(@CurrentTenant() tenantId: string) {
    return this.savingsSettings.getForEdit(tenantId);
  }

  @Patch('savings-settings')
  @UseGuards(SuperAdminGuard)
  updateSavingsSettings(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateAiSavingsSettingsDto,
  ) {
    return this.savingsSettings.update(tenantId, dto, userId);
  }

  @Get('technical-service')
  @RequireArea(AgentArea.TECHNICAL_SERVICE)
  getTechnicalService(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
    @Query() query: DashboardPeriodQueryDto,
  ) {
    const now = new Date();
    return this.technicalDashboard.getSummary(
      tenantId,
      user,
      now,
      requireRange(query, now),
    );
  }

  /** Tiempos de respuesta y de resolución, y cuándo escriben los clientes, en el período. */
  @Get('technical-service/performance')
  @RequireArea(AgentArea.TECHNICAL_SERVICE)
  getTechnicalPerformance(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
    @Query() query: DashboardPeriodQueryDto,
  ) {
    const now = new Date();
    return this.technicalPerformance.getPerformance(
      tenantId,
      user,
      requireRange(query, now),
      now,
    );
  }

  /** Páginas impresas por los clientes contadores en los últimos meses. */
  @Get('accounting/pages')
  @RequireArea(AgentArea.ACCOUNTING)
  getAccountingPages(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
  ) {
    return this.accountingPages.getPages(tenantId, user);
  }

  /** Informe mensual de Contadores (aaaa-mm). */
  @Get('accounting/report')
  @RequireArea(AgentArea.ACCOUNTING)
  getAccountingReport(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
    @Query() query: AccountingReportQueryDto,
  ) {
    return this.accountingReport.getReport(tenantId, user, query.month);
  }

  @Get('accounting')
  @RequireArea(AgentArea.ACCOUNTING)
  getAccounting(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
  ) {
    return this.accountingDashboard.getSummary(tenantId, user);
  }

  @Get('collections')
  @RequireArea(AgentArea.COLLECTIONS)
  getCollections(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
  ) {
    return this.collectionsDashboard.getSummary(tenantId, user);
  }
}
