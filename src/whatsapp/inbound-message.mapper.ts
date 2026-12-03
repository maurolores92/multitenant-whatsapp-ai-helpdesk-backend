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
 * Tipos que solo procesa Contadores: el cliente puede mandar el contador como documento, audio o video.
 * Cualquiera de ellos cuenta como respuesta. Soporte Técnico no los recibe, para no alterar su IA.
 */
const mapAccountingOnlyMessage = (
  msg: MetaInboundMessage,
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
        '[Audio enviado por el cliente]',
        msg.audio,
        'audio/ogg',
      );
    case 'video':
      return withMedia(
        msg.video?.caption?.trim() || '[Video enviado por el cliente]',
        msg.video,
        'video/mp4',
      );
    case 'sticker':
      return withMedia(
        '[Sticker enviado por el cliente]',
        msg.sticker,
        'image/webp',
      );
    default:
      return null;
  }
};

/**
 * Traduce un mensaje entrante de Meta al formato del chat. Devuelve null si el tipo no se procesa
 * (ej. reacciones o ubicaciones), que se ignoran como hasta ahora.
 */
export const mapInboundMessage = (
  msg: MetaInboundMessage,
  area?: AgentArea | null,
): MappedInboundMessage | null => {
  if (msg.type === 'text') {
    const body = msg.text?.body;
    return body ? { text: body } : null;
  }
  if (msg.type === 'image') {
    return withMedia(
      msg.image?.caption?.trim() || '[Imagen enviada por el cliente]',
      msg.image,
      'image/jpeg',
    );
  }
  return area === AgentArea.ACCOUNTING ? mapAccountingOnlyMessage(msg) : null;
};
