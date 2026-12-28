import { SenderType } from '@prisma/client';

/** Texto con el que se guarda una nota de voz hasta que se transcribe. */
export const AUDIO_PLACEHOLDER = '[Audio enviado por el cliente]';
const TRANSCRIBED_AUDIO_LABEL = '[Audio transcripto]:';

export interface ChatMediaMessage {
  id: string;
  senderType: SenderType;
  content: string;
  mediaUrl?: string | null;
}

export const describeTranscribedAudio = (text: string) =>
  `${TRANSCRIBED_AUDIO_LABEL} ${text}`;

/** Archivo de una nota de voz del cliente todavía sin transcribir (null si no lo es). */
export const readPendingAudio = (
  message: ChatMediaMessage,
): { data: string; mimeType: string } | null => {
  if (message.senderType !== SenderType.CUSTOMER) return null;
  if (message.content !== AUDIO_PLACEHOLDER) return null;

  // WhatsApp informa "audio/ogg; codecs=opus": Gemini espera el tipo sin parámetros
  const match = /^data:(audio\/[^;,]+)[^,]*;base64,(.+)$/s.exec(
    message.mediaUrl ?? '',
  );
  return match ? { mimeType: match[1].trim(), data: match[2] } : null;
};
