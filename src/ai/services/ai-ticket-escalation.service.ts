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
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { EscalationPayloadData } from '../ai-escalation.types';
import { buildUnregisteredCustomerUpdate } from '../unregistered-customer.policy';
import {
  buildTicketCreatedTitle,
  formatTicketCode,
} from '../ticket-notification.formatter';
import { resolveTicketCategory } from '../ticket-category.policy';
import {
  loadCustomerCoverages,
  loadEquipmentCoverage,
} from '../contract-coverage.context';

const CLOSED_STATUSES = [TicketStatus.RESOLVED, TicketStatus.CANCELLED];

export interface EscalationRequest {
  tenantId: string;
  agentId?: string;
  conversationId: string;
  customerId: string;
  shouldEscalate?: boolean;
  data: EscalationPayloadData;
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

    const category = await this.determineCategory(request);
    const openTicket = await this.findOpenTicket(request, category);
    if (openTicket) return this.appendNotes(openTicket, request);

    return this.createTicket(request, category);
  }

  /**
   * Determina si el ticket va a Insumos o a Soporte Técnico según el contrato del equipo (o de todos
   * los equipos del cliente si no se identificó cuál) y lo que pide. Ver ticket-category.policy.
   */
  private async determineCategory({
    tenantId,
    customerId,
    data,
  }: EscalationRequest): Promise<TicketCategory> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { externalCode: true },
    });
    const isUnregisteredCustomer = !customer?.externalCode;
    const hasIdentifiedEquipment = Boolean(data.equipmentId);

    const [equipmentCoverage, customerCoverages] = await Promise.all([
      data.equipmentId
        ? loadEquipmentCoverage(this.prisma, tenantId, data.equipmentId)
        : Promise.resolve(null),
      !hasIdentifiedEquipment && !isUnregisteredCustomer
        ? loadCustomerCoverages(this.prisma, tenantId, customerId)
        : Promise.resolve([]),
    ]);

    return resolveTicketCategory({
      aiRequestedCategory: data.ticketCategory,
      ticketReason: data.ticketReason,
      requestedSupply: data.requestedSupply,
      equipmentCoverage,
      hasIdentifiedEquipment,
      customerCoverages,
      isUnregisteredCustomer,
    });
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

  /** Guard anti-duplicación: ticket indicado por la IA, o abierto de la misma categoría/equipo/conversación. */
  private async findOpenTicket(
    { tenantId, conversationId, data }: EscalationRequest,
    category: TicketCategory,
  ) {
    const openWhere = { tenantId, status: { notIn: CLOSED_STATUSES } };

    if (data.existingTicketId) {
      const byId = await this.prisma.ticket.findFirst({
        where: { ...openWhere, id: data.existingTicketId },
      });
      if (byId) return byId;
    }

    return this.prisma.ticket.findFirst({
      where: data.equipmentId
        ? { ...openWhere, category, equipmentId: data.equipmentId }
        : { ...openWhere, category, conversationId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async appendNotes(
    openTicket: Ticket,
    request: EscalationRequest,
  ): Promise<Ticket> {
    const { tenantId, conversationId, data, shouldEscalate = true } = request;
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
          ? { equipmentId: data.equipmentId }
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
      action: 'TICKET_NOTES_APPENDED_BY_AI',
      entity: 'Ticket',
      entityId: updatedTicket.id,
      payload: {
        conversationId,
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
    { tenantId, agentId, conversationId, customerId, data }: EscalationRequest,
    category: TicketCategory,
  ): Promise<Ticket> {
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: ConversationStatus.WAITING_AGENT,
        aiDiagnostic: data.diagnosticSummary,
      },
    });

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
        reason: isSupplies
          ? TicketReason.TONER_SUPPLIES
          : data.ticketReason || TicketReason.OTHER,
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
      {
        conversationId,
        status: ConversationStatus.WAITING_AGENT,
        aiDiagnostic: data.diagnosticSummary,
        ticketId: ticket.id,
      },
    );

    await this.auditService.log({
      tenantId,
      action: 'TICKET_ESCALATED_BY_AI',
      entity: 'Ticket',
      entityId: ticket.id,
      payload: {
        conversationId,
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
