import { MetaInboundMessage } from '../inbound-message.mapper';
import { MetaStatusPayload } from '../message-delivery.mapper';

/** Mensaje entrante del cliente (`value.messages`). */
export interface MetaWebhookMessage extends MetaInboundMessage {
  id?: string;
  from?: string;
}

/** Mensaje enviado desde la app WhatsApp Business en coexistencia (`value.message_echoes`). */
export interface MetaWebhookEcho extends MetaInboundMessage {
  id?: string;
  from?: string;
  to?: string;
}

export interface MetaWebhookContact {
  wa_id?: string;
  profile?: { name?: string };
}

/** Contenido de un cambio del webhook de WhatsApp (solo los campos que usamos). */
export interface MetaWebhookChangeValue {
  messaging_product?: string;
  metadata?: { phone_number_id?: string };
  contacts?: MetaWebhookContact[];
  messages?: MetaWebhookMessage[];
  message_echoes?: MetaWebhookEcho[];
  statuses?: MetaStatusPayload[];
}

/** Aviso del webhook de Meta (`POST /whatsapp/webhook`). */
export interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    changes?: Array<{ field?: string; value?: MetaWebhookChangeValue }>;
  }>;
}
