import { AgentArea, ConversationStatus } from '@prisma/client';
import { canSendAiReply, shouldAiAnswer } from './ai-reply.policy';

describe('shouldAiAnswer', () => {
  const afterTicket = {
    status: ConversationStatus.WAITING_AGENT,
    area: AgentArea.TECHNICAL_SERVICE,
    aiEnabled: true,
    isVip: false,
  };

  it('sigue contestando después de generar el ticket', () => {
    expect(shouldAiAnswer(afterTicket)).toBe(true);
  });

  it('contesta cuando el operador devuelve el chat a la IA', () => {
    expect(
      shouldAiAnswer({
        ...afterTicket,
        status: ConversationStatus.BOT_HANDLING,
      }),
    ).toBe(true);
  });

  it.each([
    ['un operador tomó el chat', { status: ConversationStatus.AGENT_HANDLING }],
    ['la IA está deshabilitada', { aiEnabled: false }],
    ['es Cliente VIP', { isVip: true }],
    ['el módulo no usa tickets', { area: AgentArea.GENERAL }],
  ])('no contesta si %s', (_case, change) => {
    expect(shouldAiAnswer({ ...afterTicket, ...change })).toBe(false);
  });
});

describe('canSendAiReply', () => {
  it('descarta la respuesta preparada si un operador tomó el chat o se cerró', () => {
    expect(canSendAiReply(ConversationStatus.WAITING_AGENT)).toBe(true);
    expect(canSendAiReply(ConversationStatus.AGENT_HANDLING)).toBe(false);
    expect(canSendAiReply(ConversationStatus.RESOLVED)).toBe(false);
    expect(canSendAiReply(null)).toBe(false);
  });
});
