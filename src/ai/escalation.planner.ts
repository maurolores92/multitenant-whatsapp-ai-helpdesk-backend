import {
  Ticket,
  TicketCategory,
  TicketReason,
  TicketStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EscalationPayloadData } from './ai-escalation.types';
import {
  loadCustomerCoverages,
  loadEquipmentCoverage,
} from './contract-coverage.context';
import { resolveTicketCategory } from './ticket-category.policy';
import { isSameIssue } from './ticket-duplicate.policy';

const CLOSED_STATUSES = [TicketStatus.RESOLVED, TicketStatus.CANCELLED];

export interface EscalationScope {
  tenantId: string;
  /** Sin conversación (simulador) solo se buscan tickets abiertos por equipo. */
  conversationId?: string;
  customerId: string;
  data: EscalationPayloadData;
}

export interface EscalationPlan {
  category: TicketCategory;
  reason: TicketReason;
  /** Ticket abierto que recibe la nota. null: se crea uno nuevo. */
  openTicket: Ticket | null;
}

/**
 * Determina si el ticket va a Insumos o a Soporte Técnico según el contrato del equipo (o de todos
 * los equipos del cliente si no se identificó cuál) y lo que pide. Ver ticket-category.policy.
 */
const determineCategory = async (
  prisma: PrismaService,
  { tenantId, customerId, data }: EscalationScope,
): Promise<TicketCategory> => {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { externalCode: true },
  });
  const isUnregisteredCustomer = !customer?.externalCode;
  const hasIdentifiedEquipment = Boolean(data.equipmentId);

  const [equipmentCoverage, customerCoverages] = await Promise.all([
    data.equipmentId
      ? loadEquipmentCoverage(prisma, tenantId, data.equipmentId)
      : Promise.resolve(null),
    !hasIdentifiedEquipment && !isUnregisteredCustomer
      ? loadCustomerCoverages(prisma, tenantId, customerId)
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
};

/** Ticket abierto al que corresponde sumarle una nota: el que indicó la IA o el del mismo caso. */
const findOpenTicket = async (
  prisma: PrismaService,
  { tenantId, conversationId, data }: EscalationScope,
  issue: { category: TicketCategory; reason: TicketReason },
): Promise<Ticket | null> => {
  const openWhere = { tenantId, status: { notIn: CLOSED_STATUSES } };

  if (data.existingTicketId) {
    const byId = await prisma.ticket.findFirst({
      where: { ...openWhere, id: data.existingTicketId },
    });
    if (byId) return byId;
  }

  const sources = [
    ...(data.equipmentId ? [{ equipmentId: data.equipmentId }] : []),
    ...(conversationId ? [{ conversationId }] : []),
  ];
  if (sources.length === 0) return null;

  const candidates = await prisma.ticket.findMany({
    where: { ...openWhere, OR: sources },
    orderBy: { createdAt: 'desc' },
  });
  // Una nota o un aviso de revisión van al caso abierto del chat, sea cual sea su motivo
  const isNote = data.isChatReview || data.ticketAction === 'APPEND_NOTES';
  const matches = candidates.filter((ticket) =>
    isNote
      ? !data.equipmentId ||
        !ticket.equipmentId ||
        ticket.equipmentId === data.equipmentId
      : isSameIssue(ticket, {
          ...issue,
          equipmentId: data.equipmentId,
          problemTypeId: data.problemTypeId,
        }),
  );

  return (
    matches.find(
      ({ equipmentId }) => equipmentId && equipmentId === data.equipmentId,
    ) ??
    matches[0] ??
    null
  );
};

/** Decide qué hacer con el pedido de ticket de la IA. Solo lee: también lo usa el simulador. */
export const planEscalation = async (
  prisma: PrismaService,
  scope: EscalationScope,
): Promise<EscalationPlan> => {
  const category = await determineCategory(prisma, scope);
  const reason =
    category === TicketCategory.SUPPLIES
      ? TicketReason.TONER_SUPPLIES
      : scope.data.ticketReason || TicketReason.OTHER;

  return {
    category,
    reason,
    openTicket: await findOpenTicket(prisma, scope, { category, reason }),
  };
};
