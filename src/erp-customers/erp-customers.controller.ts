import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { ErpCustomersService } from './erp-customers.service';
import { ListErpCustomersDto } from './dto/list-erp-customers.dto';

/**
 * Clientes, equipos y contratos guardados de la sincronización diaria con el ERP (solo lectura).
 * Módulo Soporte Técnico, permiso VIEW_EQUIPMENT.
 */
@Controller('erp-customers')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.TECHNICAL_SERVICE)
@RequirePermissions(PERMISSIONS.VIEW_EQUIPMENT)
export class ErpCustomersController {
  constructor(private readonly service: ErpCustomersService) {}

  @Get()
  list(@CurrentTenant() tenantId: string, @Query() query: ListErpCustomersDto) {
    return this.service.list(tenantId, query);
  }

  /** Tipos de contrato sincronizados (para el filtro de la página). Antes de :id. */
  @Get('contract-types')
  contractTypes(@CurrentTenant() tenantId: string) {
    return this.service.contractTypes(tenantId);
  }

  @Get(':id')
  findOne(@CurrentTenant() tenantId: string, @Param('id') id: string) {
    return this.service.findOne(tenantId, id);
  }
}
