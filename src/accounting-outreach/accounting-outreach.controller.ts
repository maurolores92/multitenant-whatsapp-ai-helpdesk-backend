import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AccountingOutreachConfigService } from './accounting-outreach-config.service';
import { UpdateOutreachConfigDto } from './dto/update-outreach-config.dto';

/**
 * Envíos programados de Contadores. Accesible para quien tenga el permiso
 * MANAGE_ACCOUNTING_OUTREACH en el módulo Contadores.
 */
@Controller('agents/:agentId/accounting-outreach')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.ACCOUNTING)
@RequirePermissions(PERMISSIONS.MANAGE_ACCOUNTING_OUTREACH)
export class AccountingOutreachController {
  constructor(
    private readonly configService: AccountingOutreachConfigService,
  ) {}

  @Get()
  getConfig(
    @CurrentTenant() tenantId: string,
    @Param('agentId') agentId: string,
  ) {
    return this.configService.getConfig(tenantId, agentId);
  }

  /** Plantillas aprobadas en Meta para elegir el mensaje inicial y las insistencias. */
  @Get('templates')
  listTemplates(
    @CurrentTenant() tenantId: string,
    @Param('agentId') agentId: string,
  ) {
    return this.configService.listTemplates(tenantId, agentId);
  }

  @Put()
  updateConfig(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('agentId') agentId: string,
    @Body() dto: UpdateOutreachConfigDto,
  ) {
    return this.configService.updateConfig(tenantId, agentId, dto, userId);
  }
}
