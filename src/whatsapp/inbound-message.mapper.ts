import { AgentArea } from '@prisma/client';

/** Mensaje entrante de Meta Cloud API (solo los campos que usamos). */
export interface MetaInboundMessage {
  type?: string;
  text?: { body?: string };
  image?: MetaInboundMedia;
  document?: MetaInboundMedia & { filename?: string };
  audio?: MetaInboundMedia;
  video?: MetaInboundMedia;
  sticker?: MetaInboundMedia;
}

interface MetaInboundMedia {
  id?: string;
  mime_type?: string;
  caption?: string;
}

export interface MappedInboundMessage {
  text: string;
  media?: { id: string; fallbackMimeType: string };
}

const withMedia = (
  text: string,
  media: MetaInboundMedia | undefined,
  fallbackMimeType: string,
): MappedInboundMessage => ({
  text,
  media: media?.id
    ? { id: media.id, fallbackMimeType: media.mime_type || fallbackMimeType }
    : undefined,
});

/**
 * Traduce los tipos multimedia extendidos (documentos, audios, videos, stickers).
 * Para mensajes entrantes solo los usa Contadores; para ecos de Coexistencia se aceptan en cualquier área.
 */
const mapExtendedMediaMessage = (
  msg: MetaInboundMessage,
  originLabel: 'por el cliente' | 'desde WhatsApp Business',
): MappedInboundMessage | null => {
  switch (msg.type) {
    case 'document': {
      const label =
        msg.document?.caption?.trim() ||
        `[Documento: ${msg.document?.filename || 'archivo'}]`;
      return withMedia(label, msg.document, 'application/pdf');
    }
    case 'audio':
      return withMedia(
        `[Audio enviado ${originLabel}]`,
        msg.audio,
        'audio/ogg',
      );
    case 'video':
      return withMedia(
        msg.video?.caption?.trim() || `[Video enviado ${originLabel}]`,
        msg.video,
        'video/mp4',
      );
    case 'sticker':
      return withMedia(
        `[Sticker enviado ${originLabel}]`,
        msg.sticker,
        'image/webp',
      );
    default:
      return null;
  }
};

const mapCoreMessage = (
  msg: MetaInboundMessage,
  originLabel: 'por el cliente' | 'desde WhatsApp Business',
): MappedInboundMessage | null => {
  if (msg.type === 'text') {
    const body = msg.text?.body;
    return body ? { text: body } : null;
  }
  if (msg.type === 'image') {
    return withMedia(
      msg.image?.caption?.trim() || `[Imagen enviada ${originLabel}]`,
      msg.image,
      'image/jpeg',
    );
  }
  return null;
};

/**
 * Traduce un mensaje entrante de Meta al formato del chat. Devuelve null si el tipo no se procesa
 * (ej. reacciones o ubicaciones), que se ignoran como hasta ahora.
 */
export const mapInboundMessage = (
  msg: MetaInboundMessage,
  area?: AgentArea | null,
): MappedInboundMessage | null => {
  const core = mapCoreMessage(msg, 'por el cliente');
  if (core) return core;

  return area === AgentArea.ACCOUNTING
    ? mapExtendedMediaMessage(msg, 'por el cliente')
    : null;
};

/**
 * Traduce un eco saliente (`smb_message_echoes`) enviado manualmente desde la app WhatsApp Business
 * en modo Coexistencia. Ignora `unsupported` (p. ej. ediciones nativas sin payload soportado por Meta).
 */
export const mapEchoMessage = (
  msg: MetaInboundMessage,
): MappedInboundMessage | null => {
  if (msg.type === 'unsupported') return null;

  return (
    mapCoreMessage(msg, 'desde WhatsApp Business') ??
    mapExtendedMediaMessage(msg, 'desde WhatsApp Business')
  );
};
