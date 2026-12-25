import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  TicketCategory,
  TicketStatus,
  ServiceType,
  TicketPriority,
  TicketSource,
  TicketReason,
} from '@prisma/client';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import { TECHNICAL_TICKETS_FILTER } from './technical-tickets.filter';

/**
 * Registra cuándo el ticket pasó a Resuelto (para medir el tiempo de resolución).
 * Si se reabre, se borra; si ya estaba resuelto, no se toca.
 */
const resolvedAtChange = (
  currentStatus: TicketStatus,
  nextStatus?: TicketStatus,
) => {
  if (!nextStatus || nextStatus === currentStatus) return {};
  return {
    resolvedAt: nextStatus === TicketStatus.RESOLVED ? new Date() : null,
  };
};

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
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
   * Obtiene los tickets/órdenes de la empresa filtrados por categoría (Soporte Técnico o Insumos)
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

    return this.prisma.ticket.findMany({
      where: {
        tenantId,
        ...TECHNICAL_TICKETS_FILTER,
        category,
        ...(status ? { status } : {}),
        ...(serviceType ? { serviceType } : {}),
        ...(reason ? { reason } : {}),
        ...(source ? { source } : {}),
      },
      include: {
        customer: true,
        equipment: true,
        problemType: true,
        conversation: {
          select: {
            id: true,
            status: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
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

    const updated = await this.prisma.ticket.update({
      where: { id },
      data: {
        ...(dto.customerId ? { customerId: dto.customerId } : {}),
        ...(dto.equipmentId !== undefined ? { equipmentId: dto.equipmentId || null } : {}),
        ...(dto.problemTypeId !== undefined ? { problemTypeId: dto.problemTypeId || null } : {}),
        ...(dto.status ? { status: dto.status } : {}),
        ...resolvedAtChange(current.status, dto.status),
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
      payload: dto,
    });

    return updated;
  }
}
