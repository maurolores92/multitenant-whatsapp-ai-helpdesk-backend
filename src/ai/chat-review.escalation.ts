import { ServiceType, TicketPriority, TicketReason } from '@prisma/client';
import { EscalationPayloadData } from './ai-escalation.types';

/** Respuesta neutra cuando la IA no pudo contestar: sin nombre ni plazos, como piden las reglas. */
export const buildReviewReplyText = (companyName: string) =>
  `Gracias por escribir a ${companyName}. Ya dejamos registrada tu consulta para que el equipo se comunique con vos.`;

/**
 * Ticket para que una persona revise un chat que la IA no pudo resolver por una falla técnica. Se crea aunque
 * falten el ID del equipo y el nombre: el teléfono sale del chat.
 */
export const buildChatReviewEscalation = (params: {
  cause: string;
  latestMessage: string;
  detail?: string;
}): EscalationPayloadData => ({
  ticketAction: 'CREATE',
  isChatReview: true,
  reason: `Revisar chat: ${params.cause}`,
  ticketReason: TicketReason.OTHER,
  serviceType: ServiceType.REMOTE_WHATSAPP,
  priority: TicketPriority.LOW,
  diagnosticSummary: `Revisar chat: ${params.cause}. Último mensaje del cliente: "${params.latestMessage}"${params.detail ? `. ${params.detail}` : ''}`,
});
