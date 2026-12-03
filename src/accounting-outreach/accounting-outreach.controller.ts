import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AccountingOutreachConfigService } from './accounting-outreach-config.service';
import { UpdateOutreachConfigDto } from './dto/update-outreach-config.dto';

/**
 * Envíos programados de Contadores. Se configuran desde Configuración > Módulos,
 * pantalla exclusiva del superadministrador: el endpoint aplica la misma restricción.
 */
@Controller('agents/:agentId/accounting-outreach')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions(PERMISSIONS.MANAGE_WHATSAPP_CONFIG)
export class AccountingOutreachController {
  constructor(
    private readonly configService: AccountingOutreachConfigService,
  ) {}

  private assertModulesAccess(role: Role) {
    if (role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Solo quien administra los módulos puede configurar los envíos',
      );
    }
  }

  @Get()
  getConfig(
    @CurrentTenant() tenantId: string,
    @CurrentUser('role') role: Role,
    @Param('agentId') agentId: string,
  ) {
    this.assertModulesAccess(role);
    return this.configService.getConfig(tenantId, agentId);
  }

  @Put()
  updateConfig(
    @CurrentTenant() tenantId: string,
    @CurrentUser('role') role: Role,
    @CurrentUser('id') userId: string,
    @Param('agentId') agentId: string,
    @Body() dto: UpdateOutreachConfigDto,
  ) {
    this.assertModulesAccess(role);
    return this.configService.updateConfig(tenantId, agentId, dto, userId);
  }
}
