import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AgentArea, Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CollectionsDebtorsService } from './collections-debtors.service';
import { CollectionsSyncService } from './collections-sync.service';
import { CollectionsSyncSettingsService } from './collections-sync-settings.service';
import { UpdateCollectionsSyncSettingsDto } from './dto/update-collections-sync-settings.dto';

interface SessionUser {
  id: string;
  role: Role;
  tenantId: string;
}

/**
 * Sincronización de estados de cuenta de una empresa (Módulos > Cobranzas). Como la sincronización
 * del ERP, recibe la empresa en la ruta: el superadmin puede gestionar cualquiera; el resto, solo la suya.
 */
@Controller('tenants/:tenantId/collections-sync')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.COLLECTIONS)
@RequirePermissions(PERMISSIONS.MANAGE_COLLECTIONS_SYNC)
export class CollectionsSyncController {
  constructor(
    private readonly debtors: CollectionsDebtorsService,
    private readonly sync: CollectionsSyncService,
    private readonly settings: CollectionsSyncSettingsService,
  ) {}

  private assertCanAccessTenant(user: SessionUser, tenantId: string) {
    if (user.role === Role.SUPER_ADMIN || user.tenantId === tenantId) return;
    throw new ForbiddenException(
      'No tenés permisos para sincronizar los estados de cuenta de otra compañía',
    );
  }

  /** Estado de la sincronización de HC y BK y su configuración automática. */
  @Get()
  async getStatus(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: SessionUser,
  ) {
    this.assertCanAccessTenant(user, tenantId);
    const [companies, settings] = await Promise.all([
      this.debtors.syncStatus(tenantId),
      this.settings.get(tenantId),
    ]);
    return { running: this.sync.isRunning(tenantId), companies, settings };
  }

  /** Activa o desactiva la sincronización automática y define su hora (hora argentina). */
  @Patch('settings')
  updateSettings(
    @Param('tenantId') tenantId: string,
    @Body() dto: UpdateCollectionsSyncSettingsDto,
    @CurrentUser() user: SessionUser,
  ) {
    this.assertCanAccessTenant(user, tenantId);
    return this.settings.update(tenantId, dto, user.id);
  }

  /** Sincroniza ahora los estados de cuenta de HC y BK. */
  @Post()
  @HttpCode(200)
  async run(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: SessionUser,
  ) {
    this.assertCanAccessTenant(user, tenantId);
    const results = await this.sync.syncTenant(tenantId, user.id);
    return {
      results,
      companies: await this.debtors.syncStatus(tenantId),
    };
  }
}
