import { AgentArea, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiSupportService } from '../ai-support.service';
import { AiReplySchedulerService } from './ai-reply-scheduler.service';
import { ChatReviewService } from './chat-review.service';

jest.mock('../ai-support.service', () => ({ AiSupportService: class {} }));
jest.mock('./chat-review.service', () => ({ ChatReviewService: class {} }));

describe('AiReplySchedulerService', () => {
  const NOW = new Date('2026-01-10T12:00:00Z');
  const request = {
    tenantId: 't1',
    agentId: 'agent-1',
    conversationId: 'conv-1',
    customerId: 'c-1',
    messageText: 'no imprime',
  };
  const secondsFromNow = (seconds: number) =>
    new Date(NOW.getTime() + seconds * 1000);

  /** Base simulada con una sola conversación, para ver cómo queda la respuesta pendiente. */
  const build = (
    row: {
      aiReplyDueAt?: Date | null;
      aiReplyAttempts?: number;
      status?: ConversationStatus;
    } = {},
  ) => {
    const conversation = {
      id: 'conv-1',
      tenantId: 't1',
      agentId: 'agent-1',
      customerId: 'c-1',
      status: ConversationStatus.BOT_HANDLING as ConversationStatus,
      aiReplyDueAt: NOW as Date | null,
      aiReplyAttempts: 0,
      messages: [{ content: 'no imprime' }],
      ...row,
    };
    const prisma = {
      conversation: {
        findUnique: jest.fn(() => Promise.resolve({ ...conversation })),
        findMany: jest.fn(({ where }: { where: { id: { notIn: string[] } } }) =>
          Promise.resolve(
            where.id.notIn.includes('conv-1') || !conversation.aiReplyDueAt
              ? []
              : [{ ...conversation }],
          ),
        ),
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: { aiReplyDueAt: Date | object };
            data: object;
          }) => {
            const isSameReply =
              !(where.aiReplyDueAt instanceof Date) ||
              where.aiReplyDueAt.getTime() ===
                conversation.aiReplyDueAt?.getTime();
            if (isSameReply) Object.assign(conversation, data);
            return Promise.resolve({ count: isSameReply ? 1 : 0 });
          },
        ),
      },
      message: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prepare = jest.fn((r: object) => Promise.resolve({ ...r }));
    const dispatch = jest.fn().mockResolvedValue({});
    const requestReview = jest.fn().mockResolvedValue(undefined);
    const service = new AiReplySchedulerService(
      prisma as unknown as PrismaService,
      {
        prepareCustomerReply: prepare,
        dispatchPreparedReply: dispatch,
      } as unknown as AiSupportService,
      { requestReview } as unknown as ChatReviewService,
    );
    return { service, prisma, conversation, prepare, dispatch, requestReview };
  };

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('debe calcular cuándo responder según la demora de la línea', () => {
    const { service } = build();
    const area = AgentArea.TECHNICAL_SERVICE;

    const dueAts = [
      service.dueAtFor({ area, aiResponseDelaySeconds: 20 }, NOW),
      service.dueAtFor({ area, aiResponseDelaySeconds: 0 }, NOW),
      service.dueAtFor({ area }, NOW),
    ];

    expect(dueAts).toEqual([secondsFromNow(20), NOW, secondsFromNow(60)]);
  });

  it('debe enviar una sola respuesta cuando llegan varios mensajes seguidos', async () => {
    const dueAt = secondsFromNow(20);
    const { service, conversation, dispatch } = build({ aiReplyDueAt: dueAt });

    service.schedule(request, secondsFromNow(10));
    service.schedule({ ...request, messageText: 'es el 4471' }, dueAt);
    await jest.advanceTimersByTimeAsync(20_000);

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ messageText: 'es el 4471' }),
    );
    expect(conversation.aiReplyDueAt).toBeNull();
  });

  it('no debe responder si un operador tomó el chat durante la espera', async () => {
    const { service, conversation, dispatch } = build();

    service.schedule(request, NOW);
    conversation.status = ConversationStatus.AGENT_HANDLING;
    await jest.advanceTimersByTimeAsync(0);

    expect(dispatch).not.toHaveBeenCalled();
    expect(conversation.aiReplyDueAt).toBeNull();
  });

  it('debe retomar tras un reinicio la respuesta que quedó pendiente', async () => {
    const { service, conversation, dispatch } = build({
      aiReplyDueAt: secondsFromNow(-300),
    });

    await service.handleTick();

    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining(request));
    expect(conversation.aiReplyDueAt).toBeNull();
  });

  it('no debe repetir una respuesta que ya había salido antes del corte', async () => {
    const { service, prisma, conversation, dispatch } = build();
    prisma.message.findFirst.mockResolvedValue({ id: 'bot-1' });

    await service.handleTick();

    expect(dispatch).not.toHaveBeenCalled();
    expect(conversation.aiReplyDueAt).toBeNull();
  });

  it('no debe retomar una respuesta que este proceso todavía tiene en espera', async () => {
    const { service, prepare } = build();
    service.schedule(request, secondsFromNow(20));

    await service.handleTick();

    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('debe reintentar al minuto si la IA falla', async () => {
    const { service, conversation, prepare, requestReview } = build();
    prepare.mockRejectedValue(new Error('Gemini caído'));

    await service.recoverOverdueReplies(NOW);

    expect(conversation).toMatchObject({
      aiReplyAttempts: 1,
      aiReplyDueAt: secondsFromNow(60),
    });
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('debe crear un ticket al tercer fallo y no volver a intentar', async () => {
    const { service, conversation, prepare, requestReview } = build({
      aiReplyAttempts: 2,
    });
    prepare.mockRejectedValue(new Error('Gemini caído'));

    await service.recoverOverdueReplies(NOW);

    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(conversation).toMatchObject({
      aiReplyAttempts: 0,
      aiReplyDueAt: null,
    });
  });

  it('debe dejarla pendiente si tampoco se pudo crear el ticket', async () => {
    const { service, conversation, prepare, requestReview } = build({
      aiReplyAttempts: 2,
    });
    prepare.mockRejectedValue(new Error('Gemini caído'));
    requestReview.mockRejectedValue(new Error('base caída'));

    await service.recoverOverdueReplies(NOW);

    expect(conversation.aiReplyDueAt).toEqual(NOW);
  });

  it('debe descartar la respuesta pendiente cuando contesta un operador', async () => {
    const { service, conversation, dispatch } = build();
    service.schedule(request, secondsFromNow(20));

    await service.cancelPendingReply('conv-1');
    await jest.advanceTimersByTimeAsync(20_000);

    expect(dispatch).not.toHaveBeenCalled();
    expect(conversation.aiReplyDueAt).toBeNull();
  });
});
