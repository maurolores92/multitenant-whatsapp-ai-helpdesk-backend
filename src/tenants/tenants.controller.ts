import {
  Controller,
  Get,
  Param,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { TenantsService } from './tenants.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '@prisma/client';

/**
 * Sistema de empresa única: la compañía es un contenedor interno de datos.
 * No se crean, eliminan ni editan compañías desde la API; los módulos
 * (líneas de WhatsApp por área) se gestionan en /agents y los usuarios en /users.
 */
@Controller('tenants')
@UseGuards(JwtAuthGuard)
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  /**
   * Listado de compañías (exclusivo Superadmin)
   */
  @Get()
  async findAll(@CurrentUser() user: any) {
    if (user.role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException('Solo el Superadministrador puede consultar todas las compañías');
    }
    return this.tenantsService.findAll();
  }

  /**
   * Detalle de una compañía específica
   */
  @Get(':id')
  async findOne(@Param('id') id: string, @CurrentUser() user: any) {
    if (user.role !== Role.SUPER_ADMIN && user.tenantId !== id) {
      throw new ForbiddenException('No estás autorizado para consultar esta compañía');
    }
    return this.tenantsService.findOne(id);
  }
}
