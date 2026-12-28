import { Injectable, NotFoundException } from '@nestjs/common';
import { EscalationPayloadData } from '../../ai/ai-escalation.types';
import { planEscalation } from '../../ai/escalation.planner';
import { PrismaService } from '../../prisma/prisma.service';
import { CLOSED_TICKET_STATUSES } from '../../tickets/ticket-status.constant';

const OPEN_TICKET = { notIn: CLOSED_TICKET_STATUSES };

/** Datos que muestra el simulador. Solo lee: nunca crea ni modifica tickets, contactos ni equipos. */
@Injectable()
export class SimulatorPreviewService {
  constructor(private readonly prisma: PrismaService) {}

  /** Contacto real de la empresa, para probar con sus casos previos. */
  async findContact(tenantId: string, phone: string) {
    const digits = phone.replace(/\D/g, '');
    const contact = digits
      ? await this.prisma.customer.findFirst({
          where: { tenantId, phone: { in: [`+${digits}`, digits] } },
          select: { id: true, name: true, externalCode: true },
        })
      : null;
    if (!contact) {
      throw new NotFoundException(
        'No hay ningún contacto con ese teléfono. Escribilo completo, como figura en el chat (ej. +5492266123456).',
      );
    }
    return contact;
  }

  async describeEquipment(tenantId: string, equipmentId?: string) {
    if (!equipmentId) return null;

    const [equipment, openTicket] = await Promise.all([
      this.prisma.equipment.findFirst({
        where: { id: equipmentId, tenantId },
        include: { customer: { select: { name: true, companyName: true } } },
      }),
      this.prisma.ticket.findFirst({
        where: { tenantId, equipmentId, status: OPEN_TICKET },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true },
      }),
    ]);
    if (!equipment) return null;

    const specs = (equipment.specifications ?? {}) as {
      internalCode?: string | number;
    };
    return {
      id: equipment.id,
      name: equipment.name,
      code: specs.internalCode
        ? String(specs.internalCode)
        : equipment.externalCode,
      customerName: equipment.customer.companyName || equipment.customer.name,
      openTicketId: openTicket?.id ?? null,
      openTicketStatus: openTicket?.status ?? null,
    };
  }

  /** Qué haría WhatsApp con el pedido de ticket de la IA, con sus mismas reglas. */
  async describeTicket(
    tenantId: string,
    contactId: string,
    data: EscalationPayloadData,
  ) {
    const customerId = data.resolvedCustomerId || contactId;
    const conversation = await this.prisma.conversation.findFirst({
      where: { tenantId, customerId: contactId, status: { not: 'RESOLVED' } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    const [plan, customer, equipment] = await Promise.all([
      planEscalation(this.prisma, {
        tenantId,
        conversationId: conversation?.id,
        customerId,
        data,
      }),
      this.prisma.customer.findFirst({
        where: { id: customerId, tenantId },
        select: { name: true, companyName: true },
      }),
      data.equipmentId
        ? this.prisma.equipment.findFirst({
            where: { id: data.equipmentId, tenantId },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);
    const { openTicket } = plan;

    return {
      action: openTicket ? ('APPEND_NOTES' as const) : ('CREATE' as const),
      existingTicketId: openTicket?.id ?? null,
      category: openTicket?.category ?? plan.category,
      priority: openTicket?.priority ?? data.priority,
      summary: openTicket
        ? data.additionalNotes || data.diagnosticSummary
        : data.reason,
      customerName: customer?.companyName || customer?.name || null,
      equipmentName: equipment?.name ?? data.reportedEquipment ?? null,
    };
  }
}
