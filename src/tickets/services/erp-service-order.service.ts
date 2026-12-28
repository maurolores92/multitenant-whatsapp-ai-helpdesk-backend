import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TicketCategory } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ErpServiceOrderClient } from '../../erp-sync/services/erp-service-order.client';
import { TECHNICAL_TICKETS_FILTER } from '../technical-tickets.filter';
import {
  CLOSED_TICKET_STATUSES,
  resolvedAtChange,
  statusWithServiceOrder,
} from '../ticket-status.constant';
import { TicketConversationCloserService } from './ticket-conversation-closer.service';
import { buildErpServiceOrderRequest } from '../erp-service-order.payload';

export interface ErpServiceOrderGeneration {
  tenantId: string;
  ticketId: string;
  actorUserId: string;
  /** Observaciones editadas por el operador (opcional). */
  note?: string;
}

export interface GeneratedErpServiceOrder {
  serviceOrderNumber: string;
  erpOrderId: number;
  /** false: el ERP ya tenía la orden de este ticket y devolvió esa. */
  created: boolean;
}

/**
 * Genera en el ERP la orden de servicio de un ticket de Soporte Técnico (botón del operador) y
 * guarda su número en el ticket. El aviso al cliente por WhatsApp sigue siendo un paso aparte.
 */
@Injectable()
export class ErpServiceOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly erpClient: ErpServiceOrderClient,
    private readonly conversationCloser: TicketConversationCloserService,
  ) {}

  async generate({
    tenantId,
    ticketId,
    actorUserId,
    note,
  }: ErpServiceOrderGeneration): Promise<GeneratedErpServiceOrder> {
    const ticket = await this.prisma.ticket.findFirst({
      where: {
        id: ticketId,
        tenantId,
        category: TicketCategory.TECHNICAL_SUPPORT,
        ...TECHNICAL_TICKETS_FILTER,
      },
      include: {
        customer: { select: { name: true, phone: true, externalCode: true } },
        equipment: { select: { externalCode: true, specifications: true } },
        problemType: { select: { externalCode: true } },
        conversation: {
          select: { customer: { select: { name: true, phone: true } } },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Ticket de soporte no encontrado');

    if (CLOSED_TICKET_STATUSES.includes(ticket.status)) {
      throw new BadRequestException(
        'El ticket está cerrado: no se puede generar una orden en el ERP.',
      );
    }
    if (ticket.serviceOrderNumber?.trim()) {
      throw new ConflictException(
        `El ticket ya tiene la orden de servicio N° ${ticket.serviceOrderNumber}.`,
      );
    }

    const actor = await this.prisma.user.findFirst({
      where: { id: actorUserId },
      select: { name: true },
    });
    const request = buildErpServiceOrderRequest(
      ticket,
      actor?.name ?? '',
      note,
    );
    const order = await this.erpClient.createOrder(request);

    const serviceOrderNumber = String(order.orderNumber ?? '').trim();
    if (!serviceOrderNumber) {
      throw new ConflictException(
        `El ERP creó la orden #${order.id} sin número: revisala en el ERP.`,
      );
    }

    // Con la orden generada el caso pasa al área física de soporte: queda Atendida
    const nextStatus = statusWithServiceOrder(ticket, serviceOrderNumber);
    await this.prisma.ticket.update({
      where: { id: ticket.id },
      data: {
        serviceOrderNumber,
        ...(nextStatus ? { status: nextStatus } : {}),
        ...resolvedAtChange(ticket.status, nextStatus),
      },
    });

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'TICKET_ERP_SERVICE_ORDER_CREATED',
      entity: 'Ticket',
      entityId: ticket.id,
      payload: {
        serviceOrderNumber,
        erpOrderId: order.id,
        erpCategory: order.category,
        reused: !order.created,
        machineId: request.machineId ?? null,
        codClient: request.codClient ?? null,
      },
    });

    await this.conversationCloser.closeIfNoOpenTickets({
      tenantId,
      conversationId: ticket.conversationId,
      previousStatus: ticket.status,
      nextStatus,
      actorUserId,
    });

    return { serviceOrderNumber, erpOrderId: order.id, created: order.created };
  }
}
