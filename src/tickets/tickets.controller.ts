import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TicketsService } from './tickets.service';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import { NotifyServiceOrderDto } from './dto/notify-service-order.dto';
import { GenerateErpServiceOrderDto } from './dto/generate-erp-service-order.dto';
import { ServiceOrderNoticeService } from './services/service-order-notice.service';
import { TicketCategoryService } from './services/ticket-category.service';
import { ErpServiceOrderService } from './services/erp-service-order.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AreaGuard } from '../auth/guards/area.guard';
import { RequireArea } from '../auth/decorators/require-area.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import {
  AgentArea,
  TicketCategory,
  TicketStatus,
  ServiceType,
  TicketReason,
  TicketSource,
} from '@prisma/client';

// Tickets es un módulo exclusivo de Soporte Técnico
@UseGuards(JwtAuthGuard, PermissionsGuard, AreaGuard)
@RequireArea(AgentArea.TECHNICAL_SERVICE)
@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly serviceOrderNotice: ServiceOrderNoticeService,
    private readonly ticketCategory: TicketCategoryService,
    private readonly erpServiceOrder: ErpServiceOrderService,
  ) {}

  @RequirePermissions(PERMISSIONS.ACCESS_TECHNICAL_SERVICE)
  @Get('catalogs')
  async getCatalogs(@CurrentTenant() tenantId: string) {
    return this.ticketsService.getCatalogs(tenantId);
  }

  @RequirePermissions(PERMISSIONS.MANAGE_SUPPLIES_TICKETS)
  @Get('supplies')
  async getSuppliesTickets(
    @CurrentTenant() tenantId: string,
    @Query('status') status?: TicketStatus,
    @Query('limit') limit?: number,
  ) {
    return this.ticketsService.getTenantTickets({
      tenantId,
      category: TicketCategory.SUPPLIES,
      status,
      limit: limit ? Number(limit) : 100,
    });
  }

  @RequirePermissions(PERMISSIONS.MANAGE_SUPPLIES_TICKETS)
  @Get('supplies/:id')
  async getSuppliesTicketById(
    @CurrentTenant() tenantId: string,
    @Param('id') id: string,
  ) {
    return this.ticketsService.getTicketById(
      tenantId,
      id,
      TicketCategory.SUPPLIES,
    );
  }

  @RequirePermissions(PERMISSIONS.MANAGE_SUPPLIES_TICKETS)
  @Patch('supplies/:id')
  async updateSuppliesTicket(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @Param('id') id: string,
    @Body() body: UpdateTicketDto,
  ) {
    return this.ticketsService.updateTicket(
      tenantId,
      id,
      body,
      actorUserId,
      TicketCategory.SUPPLIES,
    );
  }

  @RequirePermissions(PERMISSIONS.MANAGE_SUPPLIES_TICKETS)
  @Patch('supplies/:id/move-to-support')
  async moveToSupport(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @Param('id') ticketId: string,
  ) {
    return this.ticketCategory.move({
      tenantId,
      ticketId,
      from: TicketCategory.SUPPLIES,
      actorUserId,
    });
  }

  @RequirePermissions(PERMISSIONS.ACCESS_TECHNICAL_SERVICE)
  @Get()
  async getTickets(
    @CurrentTenant() tenantId: string,
    @Query('status') status?: TicketStatus,
    @Query('serviceType') serviceType?: ServiceType,
    @Query('reason') reason?: TicketReason,
    @Query('source') source?: TicketSource,
    @Query('limit') limit?: number,
  ) {
    return this.ticketsService.getTenantTickets({
      tenantId,
      category: TicketCategory.TECHNICAL_SUPPORT,
      status,
      serviceType,
      reason,
      source,
      limit: limit ? Number(limit) : 100,
    });
  }

  @RequirePermissions(PERMISSIONS.ACCESS_TECHNICAL_SERVICE)
  @Get(':id')
  async getTicketById(
    @CurrentTenant() tenantId: string,
    @Param('id') id: string,
  ) {
    return this.ticketsService.getTicketById(
      tenantId,
      id,
      TicketCategory.TECHNICAL_SUPPORT,
    );
  }

  @RequirePermissions(PERMISSIONS.UPDATE_TICKET)
  @Patch(':id')
  async updateTicket(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @Param('id') id: string,
    @Body() body: UpdateTicketDto,
  ) {
    return this.ticketsService.updateTicket(
      tenantId,
      id,
      body,
      actorUserId,
      TicketCategory.TECHNICAL_SUPPORT,
    );
  }

  @RequirePermissions(PERMISSIONS.UPDATE_TICKET)
  @Patch(':id/move-to-supplies')
  async moveToSupplies(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @Param('id') ticketId: string,
  ) {
    return this.ticketCategory.move({
      tenantId,
      ticketId,
      from: TicketCategory.TECHNICAL_SUPPORT,
      actorUserId,
    });
  }

  /**
   * Crea la orden de servicio en el ERP (sin asignar) y guarda su número en el ticket.
   * Es la única escritura de WhatsApp IA en el ERP: solo con el permiso CREATE_ERP_SERVICE_ORDER.
   */
  @RequirePermissions(
    PERMISSIONS.UPDATE_TICKET,
    PERMISSIONS.CREATE_ERP_SERVICE_ORDER,
  )
  @Post(':id/erp-service-order')
  async generateErpServiceOrder(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @Param('id') id: string,
    @Body() body: GenerateErpServiceOrderDto,
  ) {
    return this.erpServiceOrder.generate({
      tenantId,
      ticketId: id,
      actorUserId,
      note: body.note,
    });
  }

  @RequirePermissions(PERMISSIONS.UPDATE_TICKET)
  @Post(':id/notify-service-order')
  async notifyServiceOrder(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @Param('id') id: string,
    @Body() body: NotifyServiceOrderDto,
  ) {
    return this.serviceOrderNotice.notify({
      tenantId,
      ticketId: id,
      serviceOrderNumber: body.serviceOrderNumber,
      customMessage: body.customMessage,
      actorUserId,
    });
  }
}
