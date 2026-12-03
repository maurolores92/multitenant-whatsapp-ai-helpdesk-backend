import { Controller, Get, UseGuards } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import type { DashboardUser } from './dashboard-access';
import { TechnicalDashboardService } from './technical/technical-dashboard.service';
import { AccountingDashboardService } from './accounting/accounting-dashboard.service';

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
  ) {}

  @Get('technical-service')
  @RequireArea(AgentArea.TECHNICAL_SERVICE)
  getTechnicalService(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
  ) {
    return this.technicalDashboard.getSummary(tenantId, user);
  }

  @Get('accounting')
  @RequireArea(AgentArea.ACCOUNTING)
  getAccounting(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: DashboardUser,
  ) {
    return this.accountingDashboard.getSummary(tenantId, user);
  }
}
