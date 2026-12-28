import { ConfigService } from '@nestjs/config';
import { TicketPriority } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  generateGeminiWithEquipmentTools,
  prelookupEquipmentsFromTexts,
} from '../ai-prompt.helper';
import { AudioTranscriptionService } from './audio-transcription.service';
import { TechnicalDiagnosticService } from './technical-diagnostic.service';

jest.mock('../ai-prompt.helper', () => ({
  ...jest.requireActual<object>('../ai-prompt.helper'),
  generateGeminiWithEquipmentTools: jest.fn(),
  prelookupEquipmentsFromTexts: jest.fn(),
}));

describe('TechnicalDiagnosticService', () => {
  const askGemini = generateGeminiWithEquipmentTools as unknown as jest.Mock;
  const prelookup = prelookupEquipmentsFromTexts as unknown as jest.Mock;
  const answers = (...texts: string[]) => {
    for (const text of texts) {
      askGemini.mockResolvedValueOnce({ text, modelUsed: 'gemini-test' });
    }
  };
  const ticketJson = (equipmentId: string | null) =>
    `Ya doy aviso.\nESCALATION_JSON: ${JSON.stringify({
      shouldEscalate: true,
      ticketAction: 'CREATE',
      reason: 'No imprime',
      equipmentId,
    })}`;

  const build = (apiKey = 'clave') => {
    const prisma = {
      ticket: { findMany: jest.fn().mockResolvedValue([]) },
      equipment: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'eq-1', customerId: 'c-erp' }),
      },
    };
    const transcription = {
      transcribePending: jest.fn((messages: unknown[]) =>
        Promise.resolve(messages),
      ),
    };
    return new TechnicalDiagnosticService(
      { get: () => undefined } as unknown as ConfigService,
      prisma as unknown as PrismaService,
      transcription as unknown as AudioTranscriptionService,
    ).diagnose({
      tenant: {
        id: 't1',
        name: 'Copias SA',
        geminiApiKey: apiKey,
        geminiModel: 'gemini-test',
        aiRules: [],
        aiKnowledgeItems: [],
        aiTrainingExamples: [],
        problemTypes: [],
      },
      customer: { id: 'contacto-1', name: 'Ana', externalCode: null },
      recentMessages: [],
      latestMessage: 'no imprime, error SC 302',
    });
  };

  beforeEach(() => {
    askGemini.mockReset();
    prelookup.mockReset().mockResolvedValue([]);
  });

  it('debe pedir de nuevo el ticket si el JSON llegó cortado', async () => {
    answers('Ya doy aviso.\nESCALATION_JSON: {"should', ticketJson(null));

    const result = await build();

    expect(askGemini).toHaveBeenCalledTimes(2);
    expect(result.replyText).toBe('Ya doy aviso.');
    expect(result.escalationData?.reason).toBe('No imprime');
  });

  it('debe crear un ticket para revisar el chat si vuelve a llegar mal', async () => {
    const cut = 'Ya doy aviso.\nESCALATION_JSON: {"should';
    answers(cut, cut);

    const result = await build();

    expect(result.replyText).toBe('Ya doy aviso.');
    expect(result.escalationData).toMatchObject({
      ticketAction: 'CREATE',
      priority: TicketPriority.LOW,
      reason: expect.stringContaining('Revisar chat') as string,
    });
  });

  it('no debe asignar el ticket a un posible equipo que la IA no confirmó', async () => {
    prelookup.mockResolvedValue([
      {
        equipmentId: 'eq-ajeno',
        name: 'Ricoh',
        isExplicit: false,
        customer: { customerId: 'c-ajeno', name: 'Otro cliente' },
        activeTickets: [],
      },
    ]);
    answers(ticketJson(null));

    const { escalationData } = await build();

    expect(escalationData).toBeDefined();
    expect(escalationData?.equipmentId).toBeFalsy();
    expect(JSON.stringify(escalationData)).not.toContain('ajeno');
  });

  it('debe asignar el ticket al equipo que confirmó la IA', async () => {
    answers(ticketJson('eq-1'));

    const { escalationData } = await build();

    expect(escalationData).toMatchObject({
      equipmentId: 'eq-1',
      resolvedCustomerId: 'c-erp',
    });
  });

  it('debe lanzar error, para que se reintente, si no hay respuesta posible', async () => {
    askGemini.mockRejectedValueOnce(new Error('Gemini caído'));

    await expect(build()).rejects.toThrow('Gemini caído');
    await expect(build('your-gemini-api-key')).rejects.toThrow(
      'GEMINI_API_KEY',
    );
  });
});
