import { MessageDeliveryStatus } from '@prisma/client';
import { SendMessageResult } from './interfaces/whatsapp-provider.interface';

export interface DeliveryFields {
  whatsappMessageId?: string;
  deliveryStatus: MessageDeliveryStatus | null;
  deliveryError: string | null;
}

/** Elemento de `value.statuses` que envía el webhook de Meta. */
export interface MetaStatusPayload {
  id?: string;
  status?: string;
  errors?: Array<{
    code?: number;
    title?: string;
    message?: string;
    error_data?: { details?: string };
  }>;
}

export interface StatusUpdate {
  whatsappMessageId: string;
  status: MessageDeliveryStatus;
  error: string | null;
}

const META_STATUS: Record<string, MessageDeliveryStatus> = {
  sent: MessageDeliveryStatus.SENT,
  delivered: MessageDeliveryStatus.DELIVERED,
  read: MessageDeliveryStatus.READ,
  failed: MessageDeliveryStatus.FAILED,
};

const PROGRESS_RANK: Record<MessageDeliveryStatus, number> = {
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
  FAILED: 0,
};

/** Campos de entrega a guardar en el mensaje saliente según el resultado del envío a Meta. */
export const toDeliveryFields = (result: SendMessageResult): DeliveryFields => {
  if (result.status === 'FAILED') {
    return {
      deliveryStatus: MessageDeliveryStatus.FAILED,
      deliveryError: result.error ?? null,
    };
  }
  if (result.status === 'SIMULATED') {
    return {
      whatsappMessageId: result.whatsappMessageId,
      deliveryStatus: null,
      deliveryError: null,
    };
  }

  return {
    whatsappMessageId: result.whatsappMessageId,
    deliveryStatus: MessageDeliveryStatus.SENT,
    deliveryError: null,
  };
};

/** Traduce un elemento de `value.statuses` del webhook de Meta. Devuelve null si no es un estado conocido. */
export const parseStatusUpdate = (
  raw: MetaStatusPayload | null | undefined,
): StatusUpdate | null => {
  const status = META_STATUS[String(raw?.status ?? '')];
  if (!raw?.id || !status) return null;

  const metaError = raw.errors?.[0];
  const error = metaError
    ? String(
        metaError.error_data?.details ||
          metaError.title ||
          metaError.message ||
          metaError.code ||
          'Error de WhatsApp',
      )
    : null;

  return {
    whatsappMessageId: String(raw.id),
    status,
    error: status === MessageDeliveryStatus.FAILED ? error : null,
  };
};

/**
 * Meta puede enviar los estados fuera de orden: nunca se retrocede (leído no vuelve a entregado)
 * y un fallo solo se registra si el mensaje todavía no llegó al teléfono.
 */
export const shouldApplyStatus = (
  current: MessageDeliveryStatus | null,
  next: MessageDeliveryStatus,
) => {
  if (!current) return true;
  if (next === MessageDeliveryStatus.FAILED) {
    return current === MessageDeliveryStatus.SENT;
  }

  return PROGRESS_RANK[next] > PROGRESS_RANK[current];
};
