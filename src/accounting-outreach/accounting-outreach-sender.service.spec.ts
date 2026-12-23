import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingOutreachSenderService } from './accounting-outreach-sender.service';

// Evita cargar dependencias ESM (@nestjs/axios) en los tests unitarios
jest.mock('../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));

const TARGET = { tenantId: 'tenant-1', agentId: 'agent-acc' };
const CLIENT = { id: 'c-1', name: 'Faberi', phone: '+5492266539219' };
const MESSAGE = {
  templateName: 'contadores_inicial',
  languageCode: 'es_AR',
  body: 'Hola {{1}}',
};

describe('AccountingOutreachSenderService', () => {
  const build = (sendResult: object) => {
    const prisma = {
      accountingClient: { update: jest.fn().mockResolvedValue({}) },
      customer: { upsert: jest.fn().mockResolvedValue({ id: 'cust-1' }) },
      conversation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'conv-1' }),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      message: { create: jest.fn().mockResolvedValue({}) },
    };
    const metaCloudApi = {
      sendTemplateMessage: jest.fn().mockResolvedValue(sendResult),
    };
    const service = new AccountingOutreachSenderService(
      prisma as unknown as PrismaService,
      metaCloudApi as unknown as MetaCloudApiService,
    );
    return { prisma, metaCloudApi, service };
  };

  it('debe marcar al cliente como enviado aunque falle la copia en el chat', async () => {
    const { prisma, service } = build({ ok: true, whatsappMessageId: 'wamid.1' });
    prisma.message.create.mockRejectedValue(new Error('conexión perdida'));

    const result = await service.sendTemplate(TARGET, CLIENT, MESSAGE, 0);

    expect(result).toEqual({ ok: true });
    expect(prisma.accountingClient.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'c-1' },
        data: expect.objectContaining({ lastOutreachLevel: 0 }),
      }),
    );
  });

  it('no debe contar como enviado lo que Meta rechazó', async () => {
    const { prisma, service } = build({ ok: false, error: 'Template not found' });

    const result = await service.sendTemplate(TARGET, CLIENT, MESSAGE, 1);

    expect(result).toEqual({ ok: false, error: 'Template not found' });
    expect(prisma.accountingClient.update).not.toHaveBeenCalled();
    expect(prisma.message.create).not.toHaveBeenCalled();
  });
});
