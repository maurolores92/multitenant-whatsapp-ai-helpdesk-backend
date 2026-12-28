import { ConversationStatus } from '@prisma/client';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import { BotReplySenderService } from './bot-reply-sender.service';

jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));
jest.mock('../../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));

describe('BotReplySenderService', () => {
  const failed = (failureKind: string) => ({
    status: 'FAILED',
    failureKind,
    error: 'falla',
  });
  const sent = { status: 'SENT', whatsappMessageId: 'wamid-1' };

  const build = (
    status: ConversationStatus = ConversationStatus.BOT_HANDLING,
  ) => {
    const sendTextMessage = jest.fn();
    const create = jest.fn(({ data }: { data: object }) =>
      Promise.resolve({ id: 'm-1', ...data }),
    );
    const service = new BotReplySenderService(
      {
        message: { create },
        conversation: {
          update: jest.fn(),
          findUnique: jest.fn().mockResolvedValue({ status }),
        },
      } as unknown as PrismaService,
      { sendTextMessage } as unknown as MetaCloudApiService,
      { emit: jest.fn() } as unknown as ConversationEventsPublisher,
    );
    const send = async () => {
      const result = service.send({
        tenantId: 't1',
        conversationId: 'conv-1',
        customer: { id: 'c-1', name: 'Ana', phone: '+549' },
        text: 'Hola',
      });
      await jest.advanceTimersByTimeAsync(10_000);
      return result;
    };
    return { send, sendTextMessage, create };
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('debe reintentar una falla pasajera y guardar un solo mensaje', async () => {
    const { send, sendTextMessage, create } = build();
    sendTextMessage
      .mockResolvedValueOnce(failed('TRANSIENT'))
      .mockResolvedValue(sent);

    const result = await send();

    expect(sendTextMessage).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledTimes(1);
    expect(result.deliveryStatus).toBe('SENT');
  });

  it('debe rendirse al tercer intento y dejarlo como fallido', async () => {
    const { send, sendTextMessage } = build();
    sendTextMessage.mockResolvedValue(failed('TRANSIENT'));

    const result = await send();

    expect(sendTextMessage).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      deliveryStatus: 'FAILED',
      deliveryError: 'falla',
    });
  });

  it.each(['REJECTED', 'UNCERTAIN'])(
    'no debe reenviar si el resultado es %s',
    async (kind) => {
      const { send, sendTextMessage } = build();
      sendTextMessage.mockResolvedValue(failed(kind));

      await send();

      expect(sendTextMessage).toHaveBeenCalledTimes(1);
    },
  );

  it('debe dejar de reintentar si un operador tomó el chat', async () => {
    const { send, sendTextMessage } = build(ConversationStatus.AGENT_HANDLING);
    sendTextMessage.mockResolvedValue(failed('TRANSIENT'));

    await send();

    expect(sendTextMessage).toHaveBeenCalledTimes(1);
  });
});
