import { AgentArea } from '@prisma/client';
import { usesTechnicalSupportTools } from '../ai/technical-support-tools.policy';
import { AUDIO_PLACEHOLDER } from '../ai/audio-message';

/** Mensaje entrante de Meta Cloud API (solo los campos que usamos). */
export interface MetaInboundMessage {
  type?: string;
  text?: { body?: string };
  image?: MetaInboundMedia;
  document?: MetaInboundMedia & { filename?: string };
  audio?: MetaInboundMedia;
  video?: MetaInboundMedia;
  sticker?: MetaInboundMedia;
  location?: {
    latitude?: number;
    longitude?: number;
    name?: string;
    address?: string;
  };
  contacts?: Array<{
    name?: { formatted_name?: string };
    phones?: Array<{ phone?: string }>;
  }>;
  /** Botón de una plantilla. */
  button?: { text?: string };
  /** Botón o lista de un mensaje interactivo. */
  interactive?: {
    button_reply?: { title?: string };
    list_reply?: { title?: string };
  };
}

interface MetaInboundMedia {
  id?: string;
  mime_type?: string;
  caption?: string;
}

export interface MappedInboundMessage {
  text: string;
  media?: { id: string; fallbackMimeType: string };
  /** false: se guarda para el operador, pero la IA no lo contesta (ej. un sticker). */
  expectsReply?: boolean;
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
 * Los usan Soporte Técnico y Contadores; para ecos de Coexistencia se aceptan en cualquier área.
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
        originLabel === 'por el cliente'
          ? AUDIO_PLACEHOLDER
          : `[Audio enviado ${originLabel}]`,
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

const describeLocation = ({
  name,
  address,
  latitude,
  longitude,
}: NonNullable<MetaInboundMessage['location']>) => {
  const place = [name, address].filter(Boolean).join(', ');
  const map =
    latitude !== undefined && longitude !== undefined
      ? `https://maps.google.com/?q=${latitude},${longitude}`
      : '';
  return `[Ubicación enviada por el cliente] ${[place, map].filter(Boolean).join(' ')}`.trim();
};

const describeContacts = (
  contacts: NonNullable<MetaInboundMessage['contacts']>,
) =>
  `[Contacto enviado por el cliente] ${contacts
    .map(({ name, phones }) =>
      [name?.formatted_name, phones?.[0]?.phone].filter(Boolean).join(' '),
    )
    .join(', ')}`.trim();

/** Mensajes sin archivo que Soporte Técnico guarda como texto. */
const mapTechnicalMessage = (
  msg: MetaInboundMessage,
): MappedInboundMessage | null => {
  switch (msg.type) {
    case 'location':
      return msg.location ? { text: describeLocation(msg.location) } : null;
    case 'contacts':
      return msg.contacts ? { text: describeContacts(msg.contacts) } : null;
    case 'button':
      return msg.button?.text ? { text: msg.button.text } : null;
    case 'interactive': {
      const title =
        msg.interactive?.button_reply?.title ??
        msg.interactive?.list_reply?.title;
      return title ? { text: title } : null;
    }
    case 'unsupported':
      return {
        text: '[El cliente envió un tipo de mensaje que WhatsApp no comparte con el sistema]',
        expectsReply: false,
      };
    default:
      return null;
  }
};

/**
 * Traduce un mensaje entrante de Meta al formato del chat. Devuelve null si el tipo no se procesa
 * (ej. reacciones). Los módulos distintos de Soporte Técnico y Contadores solo reciben texto e imágenes.
 */
export const mapInboundMessage = (
  msg: MetaInboundMessage,
  area?: AgentArea | null,
): MappedInboundMessage | null => {
  const core = mapCoreMessage(msg, 'por el cliente');
  if (core) return core;

  if (area === AgentArea.ACCOUNTING) {
    return mapExtendedMediaMessage(msg, 'por el cliente');
  }
  if (!usesTechnicalSupportTools(area)) return null;

  const media = mapExtendedMediaMessage(msg, 'por el cliente');
  if (media && msg.type === 'sticker') return { ...media, expectsReply: false };
  return media ?? mapTechnicalMessage(msg);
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
