import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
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
import { VipContactsService } from './vip-contacts.service';
import { CreateVipContactDto } from './dto/create-vip-contact.dto';
import { UpdateVipContactDto } from './dto/update-vip-contact.dto';
import { UpdateVipContactStatusDto } from './dto/update-vip-contact-status.dto';

/**
 * Clientes VIP de Soporte Técnico. Accesible para quien tenga el permiso MANAGE_VIP_CONTACTS
 * en el módulo Soporte Técnico.
 */
@Controller('vip-contacts')
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.TECHNICAL_SERVICE)
@RequirePermissions(PERMISSIONS.MANAGE_VIP_CONTACTS)
export class VipContactsController {
  constructor(private readonly vipContactsService: VipContactsService) {}

  @Get()
  list(@CurrentTenant() tenantId: string) {
    return this.vipContactsService.list(tenantId);
  }

  @Post()
  create(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateVipContactDto,
  ) {
    return this.vipContactsService.create(tenantId, dto, userId);
  }

  @Patch(':id/status')
  setStatus(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateVipContactStatusDto,
  ) {
    return this.vipContactsService.setStatus(tenantId, id, dto, userId);
  }

  @Patch(':id')
  update(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateVipContactDto,
  ) {
    return this.vipContactsService.update(tenantId, id, dto, userId);
  }

  @Delete(':id')
  remove(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.vipContactsService.remove(tenantId, id, userId);
  }
}
