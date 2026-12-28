import { AgentArea, ConversationStatus } from '@prisma/client';
import { resolveInactivityAction } from './inactive-conversation.policy';

describe('resolveInactivityAction', () => {
  const HOUR = 60 * 60 * 1000;
  const resolve = (
    status: ConversationStatus,
    hours: number,
    extra: { area?: AgentArea; hasOpenTicket?: boolean } = {},
  ) =>
    resolveInactivityAction({
      status,
      area: AgentArea.TECHNICAL_SERVICE,
      elapsedMs: hours * HOUR,
      contextHours: 12,
      hasOpenTicket: false,
      ...extra,
    });

  it('debe devolver a la IA un chat tomado por un operador tras 24 h sin mensajes', () => {
    const withoutTicket = resolve(ConversationStatus.AGENT_HANDLING, 25);
    const withTicket = resolve(ConversationStatus.AGENT_HANDLING, 25, {
      hasOpenTicket: true,
    });

    expect(withoutTicket).toBe('RESTART');
    expect(withTicket).toBe('RETURN_TO_AI');
  });

  it('debe respetar al operador antes de las 24 h y en otros módulos', () => {
    const recent = resolve(ConversationStatus.AGENT_HANDLING, 23);
    const otherModule = resolve(ConversationStatus.AGENT_HANDLING, 100, {
      area: AgentArea.GENERAL,
    });

    expect([recent, otherModule]).toEqual(['KEEP', 'KEEP']);
  });

  it('debe reiniciar el chat de la IA al vencer su ventana de memoria', () => {
    const inside = resolve(ConversationStatus.BOT_HANDLING, 11);
    const outside = resolve(ConversationStatus.BOT_HANDLING, 13);

    expect([inside, outside]).toEqual(['KEEP', 'RESTART']);
  });
});
