import { EscalationPayloadData } from './ai-escalation.types';

/** Mensaje del cliente que la IA tiene que contestar. */
export interface CustomerReplyRequest {
  tenantId: string;
  agentId?: string;
  conversationId: string;
  customerId: string;
  messageText: string;
}

/** Respuesta lista para enviar, con el ticket que corresponda crear o actualizar. */
export interface PreparedCustomerReply {
  tenantId: string;
  agentId?: string;
  conversationId: string;
  customer: { id: string; name: string; phone: string };
  replyText: string;
  escalationData?: EscalationPayloadData;
  /** Módulos sin tickets: motivo para derivar el chat a una persona. */
  handoffReason?: string | null;
}
