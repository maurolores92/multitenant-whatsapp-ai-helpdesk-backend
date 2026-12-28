import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ErpCustomersService } from './erp-customers.service';
import { ListErpCustomersDto } from './dto/list-erp-customers.dto';
import { UpdateCoverageOverrideDto } from './dto/update-coverage-override.dto';

/**
 * Clientes, equipos y contratos guardados de la sincronización diaria con el ERP.
 * Módulo Soporte Técnico, permiso VIEW_EQUIPMENT. Lo único que se edita es la excepción de cobertura
 * de un equipo (permiso MANAGE_EQUIPMENT_COVERAGE); los datos del ERP no se tocan.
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

  /** Excepción de cobertura de un equipo (tres ítems en null = se borra y vuelve a valer el ERP). */
  @Put('equipments/:equipmentId/coverage-override')
  @RequirePermissions(
    PERMISSIONS.VIEW_EQUIPMENT,
    PERMISSIONS.MANAGE_EQUIPMENT_COVERAGE,
  )
  updateCoverageOverride(
    @CurrentTenant() tenantId: string,
    @Param('equipmentId') equipmentId: string,
    @Body() dto: UpdateCoverageOverrideDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.service.updateCoverageOverride(
      tenantId,
      equipmentId,
      dto,
      user.id,
    );
  }
}
