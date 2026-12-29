import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CollectionVisitsService } from './collection-visits.service';
import { UpdateCollectionVisitDto } from './dto/update-collection-visit.dto';

/** Agenda de cobros: visitas de cobro a domicilio de la empresa de la sesión. */
@Controller('collections/visits')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.COLLECTIONS)
@RequirePermissions(PERMISSIONS.MANAGE_COLLECTION_VISITS)
export class CollectionVisitsController {
  constructor(private readonly visits: CollectionVisitsService) {}

  @Get()
  list(@CurrentTenant() tenantId: string) {
    return this.visits.list(tenantId);
  }

  /** Reprogramar, asignar el cobrador o registrar el resultado de la visita. */
  @Patch(':id')
  update(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCollectionVisitDto,
  ) {
    return this.visits.update(tenantId, id, dto, userId);
  }
}
