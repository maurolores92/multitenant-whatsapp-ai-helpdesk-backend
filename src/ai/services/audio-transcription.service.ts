import { Injectable, Logger } from '@nestjs/common';
import { createPartFromBase64, GoogleGenAI } from '@google/genai';
import { PrismaService } from '../../prisma/prisma.service';
import { generateGeminiWithFallback } from '../ai-prompt.helper';
import {
  ChatMediaMessage,
  describeTranscribedAudio,
  readPendingAudio,
} from '../audio-message';

const UNINTELLIGIBLE = 'SIN_VOZ';
const TRANSCRIPTION_PROMPT = `Transcribí textualmente esta nota de voz en español rioplatense. Escribí en cifras los códigos y números de equipo (ej. "cuarenta y cuatro setenta y uno" es 4471). Respondé solo con la transcripción, sin comentarios. Si no se entiende o no hay voz, respondé exactamente ${UNINTELLIGIBLE}.`;

/**
 * Pasa a texto las notas de voz del cliente y guarda la transcripción en el mensaje: la IA la lee como si la
 * hubiera escrito y el operador la ve junto al audio. Si falla, el mensaje queda igual y la IA pide que escriba.
 */
@Injectable()
export class AudioTranscriptionService {
  private readonly logger = new Logger(AudioTranscriptionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async transcribePending<T extends ChatMediaMessage>(
    messages: T[],
    gemini: { client: GoogleGenAI; model: string },
  ): Promise<T[]> {
    return Promise.all(
      messages.map(async (message) => {
        const audio = readPendingAudio(message);
        if (!audio) return message;

        try {
          const text = await this.transcribe(audio, gemini);
          if (!text) return message;

          const content = describeTranscribedAudio(text);
          await this.prisma.message.update({
            where: { id: message.id },
            data: { content },
          });
          return { ...message, content };
        } catch (error) {
          this.logger.warn(
            `No se pudo transcribir el audio ${message.id}: ${(error as Error).message}`,
          );
          return message;
        }
      }),
    );
  }

  private async transcribe(
    audio: { data: string; mimeType: string },
    { client, model }: { client: GoogleGenAI; model: string },
  ): Promise<string | null> {
    const { result } = await generateGeminiWithFallback(model, (candidate) =>
      client.models.generateContent({
        model: candidate,
        contents: [
          {
            role: 'user',
            parts: [
              { text: TRANSCRIPTION_PROMPT },
              createPartFromBase64(audio.data, audio.mimeType),
            ],
          },
        ],
        config: { temperature: 0 },
      }),
    );
    const text = result.text?.trim();
    return !text || text.includes(UNINTELLIGIBLE) ? null : text;
  }
}
