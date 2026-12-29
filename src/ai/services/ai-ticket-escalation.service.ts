import { Injectable, Logger } from '@nestjs/common';
import {
  ConversationStatus,
  Ticket,
  TicketCategory,
  TicketReason,
  TicketSource,
  TicketStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { openHandoff } from '../../chat/conversation-handoff.recorder';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { EscalationPayloadData } from '../ai-escalation.types';
import { buildUnregisteredCustomerUpdate } from '../unregistered-customer.policy';
import {
  buildTicketCreatedTitle,
  formatTicketCode,
} from '../ticket-notification.formatter';
import { planEscalation } from '../escalation.planner';

export interface EscalationRequest {
  tenantId: string;
  agentId?: string;
  conversationId: string;
  customerId: string;
  shouldEscalate?: boolean;
  data: EscalationPayloadData;
  /**
   * Usuario que lo pidió con "Evaluar chat con IA": el chat no cambia de estado (no se le avisa nada al cliente
   * ni se reabre) y la auditoría queda a su nombre.
   */
  requestedByUserId?: string;
}

/**
 * Crea el ticket generado por la IA de Soporte Técnico o agrega notas a uno abierto (evitando duplicados).
 * Si el cliente no está registrado en el ERP (TyM), guarda en su contacto los datos que informó.
 */
@Injectable()
export class AiTicketEscalationService {
  private readonly logger = new Logger(AiTicketEscalationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
  ) {}

  async escalate(request: EscalationRequest): Promise<Ticket> {
    await this.recordUnregisteredCustomer(request);

    const { category, reason, openTicket } = await planEscalation(
      this.prisma,
      request,
    );
    if (openTicket) return this.appendNotes(openTicket, request);

    return this.createTicket(request, category, reason);
  }

  /** Completa el contacto de un cliente no registrado; nunca toca un cliente del ERP. */
  private async recordUnregisteredCustomer({
    tenantId,
    customerId,
    data,
  }: EscalationRequest) {
    if (!data.unregisteredCustomer) return;

    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { name: true, externalCode: true },
    });
    if (!customer) return;

    const update = buildUnregisteredCustomerUpdate(
      customer,
      data.unregisteredCustomer,
    );
    if (!update) return;

    await this.prisma.customer.update({
      where: { id: customerId },
      data: update,
    });
    await this.auditService.log({
      tenantId,
      action: 'UNREGISTERED_CUSTOMER_UPDATED_BY_AI',
      entity: 'Customer',
      entityId: customerId,
      payload: { ...data.unregisteredCustomer },
    });
  }

  private async appendNotes(
    openTicket: Ticket,
    request: EscalationRequest,
  ): Promise<Ticket> {
    const { tenantId, conversationId, data, requestedByUserId } = request;
    const shouldEscalate =
      (request.shouldEscalate ?? true) && !requestedByUserId;
    const noteContent = (
      data.additionalNotes ||
      data.diagnosticSummary ||
      data.reason
    ).trim();
    const noteLine = `[Actualización WhatsApp IA - ${new Date().toLocaleString('es-AR')}]: ${noteContent}`;
    const appendLine = (current: string | null) =>
      current ? `${current}\n\n${noteLine}` : noteLine;
    const updatedDiagnostic = appendLine(openTicket.aiDiagnostic);

    const updatedTicket = await this.prisma.ticket.update({
      where: { id: openTicket.id },
      data: {
        aiDiagnostic: updatedDiagnostic,
        description: appendLine(openTicket.description),
        ...(!openTicket.equipmentId && data.equipmentId
          ? {
              equipmentId: data.equipmentId,
              // El ticket estaba a nombre del contacto: pasa al dueño del equipo
              customerId: request.customerId,
            }
          : {}),
        ...(!openTicket.reportedEquipment && data.reportedEquipment
          ? { reportedEquipment: data.reportedEquipment }
          : {}),
      },
    });

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        aiDiagnostic: updatedDiagnostic,
        ...(shouldEscalate ? { status: ConversationStatus.WAITING_AGENT } : {}),
      },
    });
    if (shouldEscalate)
      await openHandoff(this.prisma, tenantId, conversationId);

    const ticketLink =
      openTicket.category === TicketCategory.SUPPLIES
        ? '/supplies-tickets'
        : '/tickets';

    await this.conversationEvents.notify(conversationId, {
      tenantId,
      type: 'ticket.updated',
      title: `Nota agregada al Ticket #${formatTicketCode(updatedTicket.id)}`,
      body: noteContent,
      link: ticketLink,
    });

    await this.conversationEvents.emit(
      tenantId,
      conversationId,
      'chat:conversation_updated',
      {
        conversationId,
        ...(shouldEscalate ? { status: ConversationStatus.WAITING_AGENT } : {}),
        aiDiagnostic: updatedDiagnostic,
        ticketId: updatedTicket.id,
      },
    );

    await this.auditService.log({
      tenantId,
      ...(requestedByUserId ? { userId: requestedByUserId } : {}),
      action: 'TICKET_NOTES_APPENDED_BY_AI',
      entity: 'Ticket',
      entityId: updatedTicket.id,
      payload: {
        conversationId,
        requestedByOperator: Boolean(requestedByUserId),
        equipmentId: data.equipmentId || updatedTicket.equipmentId || null,
        additionalNotes: noteContent,
      },
    });

    this.logger.log(
      `[AI Anti-Duplicate] Conversación ${conversationId} -> Nota agregada a ticket abierto ${updatedTicket.id}`,
    );
    return updatedTicket;
  }

  private async createTicket(
    {
      tenantId,
      agentId,
      conversationId,
      customerId,
      data,
      requestedByUserId,
    }: EscalationRequest,
    category: TicketCategory,
    reason: TicketReason,
  ): Promise<Ticket> {
    // Pedido por un operador: el chat queda como está
    const conversationChange = requestedByUserId
      ? { aiDiagnostic: data.diagnosticSummary }
      : {
          status: ConversationStatus.WAITING_AGENT,
          aiDiagnostic: data.diagnosticSummary,
        };
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: conversationChange,
    });
    if (!requestedByUserId) {
      await openHandoff(this.prisma, tenantId, conversationId);
    }

    const isSupplies = category === TicketCategory.SUPPLIES;
    const titlePrefix = isSupplies ? 'Insumos WhatsApp' : 'Incidencia WhatsApp';

    const ticket = await this.prisma.ticket.create({
      data: {
        tenantId,
        agentId: agentId || null,
        customerId,
        conversationId,
        equipmentId: data.equipmentId,
        reportedEquipment: data.equipmentId
          ? null
          : data.reportedEquipment || null,
        problemTypeId: data.problemTypeId || null,
        title: `${titlePrefix}: ${data.reason.slice(0, 80)}`,
        description: data.reason,
        aiDiagnostic: data.diagnosticSummary,
        serviceType: data.serviceType,
        priority: data.priority,
        status: TicketStatus.OPEN,
        source: TicketSource.AI_WHATSAPP,
        reason,
        category,
      },
    });

    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { externalCode: true },
    });

    await this.conversationEvents.notify(conversationId, {
      tenantId,
      type: 'ticket.escalated',
      title: buildTicketCreatedTitle({
        ticketId: ticket.id,
        serviceType: data.serviceType,
        isUnregisteredCustomer: !customer?.externalCode,
        category,
      }),
      body: data.diagnosticSummary,
      link: isSupplies ? '/supplies-tickets' : '/tickets',
    });

    await this.conversationEvents.emit(
      tenantId,
      conversationId,
      'chat:conversation_updated',
      { conversationId, ...conversationChange, ticketId: ticket.id },
    );

    await this.auditService.log({
      tenantId,
      ...(requestedByUserId ? { userId: requestedByUserId } : {}),
      action: 'TICKET_ESCALATED_BY_AI',
      entity: 'Ticket',
      entityId: ticket.id,
      payload: {
        conversationId,
        requestedByOperator: Boolean(requestedByUserId),
        category,
        serviceType: data.serviceType,
        priority: data.priority,
        problemTypeId: data.problemTypeId || null,
        diagnosticSummary: data.diagnosticSummary,
      },
    });

    this.logger.log(
      `[AI Handoff] Conversación ${conversationId} -> Ticket ${category} creado: ${ticket.id}`,
    );
    return ticket;
  }
}
