import { SenderType } from '@prisma/client';
import { SimulateAiDto } from './dto/ai-example.dto';

/** La misma cantidad de mensajes que lee la IA por WhatsApp. */
const MAX_MESSAGES = 20;
const SIMULATION_NOTE =
  /\n*\[Simulación de (?:Ticket IA|Derivación)\]:[\s\S]*$/;

const toDataUrl = (base64: string, mimeType = 'image/jpeg') =>
  base64.startsWith('data:') ? base64 : `data:${mimeType};base64,${base64}`;

const isRecent = (timestamp: string | undefined, cutoffMs: number) => {
  const time = Date.parse(timestamp ?? '');
  return Number.isNaN(time) || time >= cutoffMs;
};

/**
 * Arma la conversación del simulador como la guarda WhatsApp: del más viejo al más nuevo, con el mensaje actual al
 * final. Los módulos sin memoria (`contextHours` null) solo leen el mensaje actual.
 */
export const buildSimulatedMessages = (
  dto: SimulateAiDto,
  contextHours: number | null,
) => {
  const cutoffMs = Date.now() - (contextHours ?? 0) * 60 * 60 * 1000;
  const history =
    contextHours === null
      ? []
      : (dto.history ?? []).filter(({ timestamp }) =>
          isRecent(timestamp, cutoffMs),
        );
  const imageUrl = dto.imageBase64
    ? toDataUrl(dto.imageBase64, dto.imageMimeType)
    : null;

  return [
    ...history.map((item) => ({
      senderType: item.sender === 'user' ? SenderType.CUSTOMER : SenderType.BOT,
      content: item.text.replace(SIMULATION_NOTE, '').trim(),
      mediaUrl: item.imageDataUrl ?? null,
    })),
    {
      senderType: SenderType.CUSTOMER,
      content:
        dto.message?.trim() ||
        (imageUrl ? '[Imagen enviada por el cliente]' : ''),
      mediaUrl: imageUrl,
    },
  ]
    .slice(-MAX_MESSAGES)
    .map((message, index) => ({ id: `simulado-${index}`, ...message }));
};
