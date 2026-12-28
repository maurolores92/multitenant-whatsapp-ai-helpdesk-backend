import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  Prisma,
  TicketCategory,
  TicketStatus,
  ServiceType,
  TicketPriority,
  TicketSource,
  TicketReason,
} from '@prisma/client';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import {
  CLOSED_TICKET_STATUSES,
  resolvedAtChange,
  statusWithServiceOrder,
} from './ticket-status.constant';
import { TicketConversationCloserService } from './services/ticket-conversation-closer.service';
import { TECHNICAL_TICKETS_FILTER } from './technical-tickets.filter';

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationCloser: TicketConversationCloserService,
  ) {}

  /**
   * Catálogos operativos del tenant para edición de tickets (clientes, equipos y problemas ERP)
   */
  async getCatalogs(tenantId: string) {
    const [customers, problemTypes] = await Promise.all([
      this.prisma.customer.findMany({
        where: { tenantId },
        include: {
          equipments: {
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.problemType.findMany({
        where: {
          tenantId,
          isActive: true,
        },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      customers,
      problemTypes,
    };
  }

  /**
   * Tickets de la empresa de una categoría (Soporte Técnico o Insumos): todos los abiertos y los cerrados más
   * recientes. `limit` solo recorta los cerrados: un ticket abierto nunca desaparece del listado.
   */
  async getTenantTickets(params: {
    tenantId: string;
    category?: TicketCategory;
    status?: TicketStatus;
    serviceType?: ServiceType;
    reason?: TicketReason;
    source?: TicketSource;
    limit?: number;
  }) {
    const {
      tenantId,
      category = TicketCategory.TECHNICAL_SUPPORT,
      status,
      serviceType,
      reason,
      source,
      limit = 100,
    } = params;

    const query = {
      where: {
        tenantId,
        ...TECHNICAL_TICKETS_FILTER,
        category,
        ...(serviceType ? { serviceType } : {}),
        ...(reason ? { reason } : {}),
        ...(source ? { source } : {}),
      },
      include: {
        customer: true,
        equipment: true,
        problemType: true,
        conversation: { select: { id: true, status: true } },
      },
    } satisfies Prisma.TicketFindManyArgs;
    const matchesStatus = status ? [{ status }] : [];

    const [open, closed] = await Promise.all([
      this.prisma.ticket.findMany({
        ...query,
        where: {
          ...query.where,
          AND: [{ status: { notIn: CLOSED_TICKET_STATUSES } }, ...matchesStatus],
        },
      }),
      this.prisma.ticket.findMany({
        ...query,
        where: {
          ...query.where,
          AND: [{ status: { in: CLOSED_TICKET_STATUSES } }, ...matchesStatus],
        },
        orderBy: { updatedAt: 'desc' },
        take: limit,
      }),
    ]);

    return [...open, ...closed].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /**
   * Obtiene el detalle de un ticket específico (opcionalmente validando su categoría)
   */
  async getTicketById(
    tenantId: string,
    id: string,
    expectedCategory?: TicketCategory,
  ) {
    const ticket = await this.prisma.ticket.findFirst({
      where: {
        id,
        ...TECHNICAL_TICKETS_FILTER,
        ...(expectedCategory ? { category: expectedCategory } : {}),
      },
      include: {
        customer: {
          include: { equipments: true },
        },
        equipment: true,
        problemType: true,
        conversation: true,
      },
    });

    if (!ticket || ticket.tenantId !== tenantId) {
      throw new NotFoundException('Ticket no encontrado');
    }

    return ticket;
  }

  /**
   * Actualiza el estado, motivo, técnico asignado o notas de resolución del ticket
   */
  async updateTicket(
    tenantId: string,
    id: string,
    dto: UpdateTicketDto,
    actorUserId: string,
    expectedCategory?: TicketCategory,
  ) {
    const current = await this.getTicketById(tenantId, id, expectedCategory);

    if (dto.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, tenantId },
      });
      if (!customer) {
        throw new NotFoundException('Cliente no encontrado para esta empresa');
      }
    }

    if (dto.equipmentId) {
      const equipment = await this.prisma.equipment.findFirst({
        where: { id: dto.equipmentId, tenantId },
      });
      if (!equipment) {
        throw new NotFoundException('Equipo no encontrado para esta empresa');
      }
    }

    if (dto.problemTypeId) {
      const problemType = await this.prisma.problemType.findFirst({
        where: { id: dto.problemTypeId, tenantId },
      });
      if (!problemType) {
        throw new NotFoundException('Tipo de problema no encontrado para esta empresa');
      }
    }

    // Un ticket de soporte que recibe su primera orden del ERP pasa a Atendida
    const nextStatus =
      current.category === TicketCategory.TECHNICAL_SUPPORT
        ? statusWithServiceOrder(current, dto.serviceOrderNumber, dto.status)
        : dto.status;

    const updated = await this.prisma.ticket.update({
      where: { id },
      data: {
        ...(dto.customerId ? { customerId: dto.customerId } : {}),
        ...(dto.equipmentId !== undefined ? { equipmentId: dto.equipmentId || null } : {}),
        ...(dto.problemTypeId !== undefined ? { problemTypeId: dto.problemTypeId || null } : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
        ...resolvedAtChange(current.status, nextStatus),
        ...(dto.priority ? { priority: dto.priority } : {}),
        ...(dto.serviceType ? { serviceType: dto.serviceType } : {}),
        ...(dto.reason ? { reason: dto.reason } : {}),
        ...(dto.serviceOrderNumber !== undefined ? { serviceOrderNumber: dto.serviceOrderNumber } : {}),
        ...(dto.resolutionNotes !== undefined ? { resolutionNotes: dto.resolutionNotes } : {}),
        ...(dto.scheduledDate !== undefined
          ? { scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : null }
          : {}),
      },
      include: {
        customer: true,
        equipment: true,
        problemType: true,
        conversation: {
          select: { id: true, status: true },
        },
      },
    });

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'TICKET_UPDATED',
      entity: 'Ticket',
      entityId: id,
      payload: nextStatus === dto.status ? dto : { ...dto, status: nextStatus },
    });
    await this.conversationCloser.closeIfNoOpenTickets({
      tenantId,
      conversationId: current.conversationId,
      previousStatus: current.status,
      nextStatus,
      actorUserId,
    });

    return updated;
  }
}
