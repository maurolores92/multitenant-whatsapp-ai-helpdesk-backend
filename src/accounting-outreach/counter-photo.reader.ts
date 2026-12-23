import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { PrismaService } from '../prisma/prisma.service';
import {
  generateGeminiWithFallback,
  resolveGeminiModel,
} from '../ai/ai-prompt.helper';

const MAX_COUNTER = 999_999_999;
const MAX_COUNTERS_PER_PHOTO = 10;

const PHOTO_INSTRUCTION = `
Sos un lector de contadores de impresoras y fotocopiadoras.
Mirá la foto y devolvé el contador TOTAL de páginas o copias de cada equipo que se vea
(en la pantalla, en una hoja de configuración o en un ticket de contadores).
- Si hay totales separados por color y blanco y negro, devolvé el total general.
- No inventes: si no se lee un contador con claridad, devolvé una lista vacía.
- Respondé solo con JSON: {"counters":[45320]}
`.trim();

/** Interpreta la respuesta de la IA: solo enteros válidos, sin repetir. */
export const parseCounterReading = (raw: string): number[] => {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as { counters?: unknown };
    if (!Array.isArray(parsed.counters)) return [];
    const raw: unknown[] = parsed.counters;
    const values = raw
      .map((value): unknown =>
        typeof value === 'string'
          ? Number(value.replace(/[.,\s]/g, ''))
          : value,
      )
      .filter(
        (value): value is number =>
          typeof value === 'number' &&
          Number.isInteger(value) &&
          value > 0 &&
          value <= MAX_COUNTER,
      );
    return [...new Set(values)].slice(0, MAX_COUNTERS_PER_PHOTO);
  } catch {
    return [];
  }
};

/**
 * Lee con Gemini el contador de una foto que mandó un Cliente Contador. Usa la clave y el modelo
 * de la línea de Contadores (o los de la empresa / del servidor). Si falla, devuelve una lista vacía
 * y la foto queda para que la revise un operador como siempre.
 */
@Injectable()
export class CounterPhotoReader {
  private readonly logger = new Logger(CounterPhotoReader.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async read(params: {
    tenantId: string;
    agentId: string;
    dataUrl: string;
  }): Promise<number[]> {
    const image = /^data:(image\/[^;]+);base64,(.+)$/s.exec(params.dataUrl);
    if (!image) return [];

    const agent = await this.prisma.whatsAppAgent.findFirst({
      where: { id: params.agentId, tenantId: params.tenantId },
      select: {
        geminiApiKey: true,
        geminiModel: true,
        tenant: { select: { geminiApiKey: true, geminiModel: true } },
      },
    });
    const apiKey =
      agent?.geminiApiKey?.trim() ||
      agent?.tenant.geminiApiKey?.trim() ||
      this.config.get<string>('GEMINI_API_KEY');
    if (!apiKey || apiKey === 'your-gemini-api-key') return [];

    const model = resolveGeminiModel(
      agent?.geminiModel || agent?.tenant.geminiModel,
      this.config.get<string>('GEMINI_MODEL'),
    );
    try {
      const client = new GoogleGenAI({ apiKey });
      const { result } = await generateGeminiWithFallback(model, (m) =>
        client.models.generateContent({
          model: m,
          contents: [
            {
              role: 'user',
              parts: [
                { text: PHOTO_INSTRUCTION },
                { inlineData: { mimeType: image[1], data: image[2] } },
              ],
            },
          ],
          config: { temperature: 0, responseMimeType: 'application/json' },
        }),
      );
      return parseCounterReading(result.text ?? '');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `[Contadores] No se pudo leer la foto con IA: ${message}`,
      );
      return [];
    }
  }
}
