import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CollectionsDebtorsService } from './collections-debtors.service';

/** Módulo Cobranzas: exige el módulo asignado y el permiso de cada pantalla. */
@Controller('collections')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.COLLECTIONS)
export class CollectionsController {
  constructor(private readonly debtors: CollectionsDebtorsService) {}

  /** Clientes del ERP con deuda, con el saldo de HC y de BK por separado. */
  @Get('debtors')
  @RequirePermissions(PERMISSIONS.VIEW_COLLECTIONS_DEBTORS)
  listDebtors(@CurrentTenant() tenantId: string) {
    return this.debtors.list(tenantId);
  }

  /** Estado de cuenta de un cliente: facturas pendientes e ítems, por empresa. */
  @Get('debtors/:clientCode')
  @RequirePermissions(PERMISSIONS.VIEW_COLLECTIONS_DEBTORS)
  getDebtor(
    @CurrentTenant() tenantId: string,
    @Param('clientCode') clientCode: string,
  ) {
    return this.debtors.detail(tenantId, clientCode);
  }
}
