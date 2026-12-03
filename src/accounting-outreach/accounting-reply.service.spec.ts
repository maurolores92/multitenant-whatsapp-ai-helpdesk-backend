import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingReplyService } from './accounting-reply.service';

jest.mock('../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));
jest.mock('./outreach-conversation.recorder', () => ({
  recordOutreachMessage: jest.fn(),
  renderOutreachBody: (body: string, name: string) =>
    body.replace('{{1}}', name),
}));

describe('AccountingReplyService', () => {
  const build = (client: object | null) => {
    const prisma = {
      accountingClient: {
        findUnique: jest.fn().mockResolvedValue(client),
        update: jest.fn(),
      },
      accountingOutreachConfig: {
        findUnique: jest.fn().mockResolvedValue({
          isEnabled: true,
          messages: { final: { body: 'Gracias {{1}}' } },
        }),
      },
    };
    const meta = {
      sendTextMessage: jest
        .fn()
        .mockResolvedValue({ whatsappMessageId: 'wamid-1' }),
    };
    const service = new AccountingReplyService(
      prisma as unknown as PrismaService,
      meta as unknown as MetaCloudApiService,
    );
    return { prisma, meta, service };
  };
  const params = {
    tenantId: 'tenant-1',
    agentId: 'agent-acc',
    phone: '+5492266539219',
  };

  it('debe marcar la primera respuesta del mes y enviar el mensaje final', async () => {
    const { prisma, meta, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
    });

    await service.handleReply(params);

    expect(prisma.accountingClient.update.mock.calls[0]).toMatchObject([
      { where: { id: 'c-1' }, data: { hasReplied: true, unansweredCount: 0 } },
    ]);
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Gracias Faberi' }),
    );
  });

  it('debe guardar en qué nivel de la campaña respondió el cliente', async () => {
    const now = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const { prisma, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      lastOutreachLevel: 2,
      cycleMonth: monthKey,
    });

    await service.handleReply(params);

    expect(prisma.accountingClient.update.mock.calls[0]).toMatchObject([
      { data: { repliedAtLevel: 2 } },
    ]);
  });

  it('no debe seguir la charla si el cliente ya respondió este mes', async () => {
    const now = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const { meta, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: true,
      cycleMonth: monthKey,
    });

    await service.handleReply(params);

    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe ignorar a contactos que no están en el listado de Contadores', async () => {
    const { prisma, meta, service } = build(null);

    await service.handleReply(params);

    expect(prisma.accountingClient.update).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });
});
