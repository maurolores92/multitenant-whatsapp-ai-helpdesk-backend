import { SendFailureKind } from '../send-failure.policy';

/**
 * SENT: Meta aceptó el mensaje. FAILED: Meta lo rechazó (el cliente no lo recibe).
 * SIMULATED: la línea no tiene credenciales; el mensaje solo queda en el panel.
 */
export interface SendMessageResult {
  whatsappMessageId?: string;
  status: 'SENT' | 'FAILED' | 'SIMULATED';
  error?: string;
  /** Solo si falló: si conviene reintentar. */
  failureKind?: SendFailureKind;
}

export interface IWhatsAppProvider {
  sendTextMessage(params: {
    tenantId: string;
    agentId?: string;
    to: string;
    text: string;
  }): Promise<SendMessageResult>;

  sendMediaMessage?(params: {
    tenantId: string;
    to: string;
    mediaUrl: string;
    caption?: string;
  }): Promise<SendMessageResult>;
}
