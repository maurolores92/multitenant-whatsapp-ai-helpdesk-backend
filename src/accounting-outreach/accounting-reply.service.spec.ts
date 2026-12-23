import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingClientOptOutService } from '../accounting-clients/services/accounting-client-opt-out.service';
import { AccountingReplyService } from './accounting-reply.service';
import { OPT_IN_CONFIRMATION, OPT_OUT_CONFIRMATION } from './opt-out-keyword';

jest.mock('../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));
jest.mock(
  '../accounting-clients/services/accounting-client-opt-out.service',
  () => ({ AccountingClientOptOutService: class {} }),
);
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
    const optOut = { setOptOut: jest.fn() };
    const service = new AccountingReplyService(
      prisma as unknown as PrismaService,
      meta as unknown as MetaCloudApiService,
      optOut as unknown as AccountingClientOptOutService,
    );
    return { prisma, meta, optOut, service };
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
      lastOutreachLevel: 0,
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

  it('debe dar de baja al cliente que responde BAJA y confirmárselo, sin enviar el mensaje final', async () => {
    const { prisma, meta, optOut, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
    });

    await service.handleReply({ ...params, text: ' Baja! ' });

    expect(optOut.setOptOut).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      clientId: 'c-1',
      optedOut: true,
      origin: 'WHATSAPP',
    });
    expect(meta.sendTextMessage).toHaveBeenCalledTimes(1);
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: OPT_OUT_CONFIRMATION }),
    );
    const updatedFields = prisma.accountingClient.update.mock.calls.map(
      ([arg]) => Object.keys((arg as { data: object }).data),
    );
    expect(updatedFields.flat()).not.toContain('hasReplied');
  });

  it('debe dar de alta al cliente dado de baja que responde ALTA', async () => {
    const { meta, optOut, service } = build({
      id: 'c-1',
      name: 'Faberi',
      optedOutAt: new Date('2026-11-02T12:00:00Z'),
    });

    await service.handleReply({ ...params, text: 'ALTA' });

    expect(optOut.setOptOut).toHaveBeenCalledWith(
      expect.objectContaining({ optedOut: false, origin: 'WHATSAPP' }),
    );
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: OPT_IN_CONFIRMATION }),
    );
  });

  it('no debe dar de baja si BAJA viene dentro de una frase', async () => {
    const { meta, optOut, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
    });

    await service.handleReply({
      ...params,
      text: 'Ya les mandé el contador, la máquina está de baja',
    });

    expect(optOut.setOptOut).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Gracias Faberi' }),
    );
  });

  it('no debe enviar el mensaje final a un cliente dado de baja que responde otra cosa', async () => {
    const { prisma, meta, optOut, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      optedOutAt: new Date('2026-11-02T12:00:00Z'),
    });

    await service.handleReply({ ...params, text: 'Hola, consulta' });

    expect(prisma.accountingClient.update).toHaveBeenCalled();
    expect(optOut.setOptOut).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe tratar ALTA como una respuesta común si el cliente no estaba dado de baja', async () => {
    const { meta, optOut, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      lastOutreachLevel: 0,
    });

    await service.handleReply({ ...params, text: 'alta' });

    expect(optOut.setOptOut).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Gracias Faberi' }),
    );
  });

  it('no debe enviar la respuesta automática si este mes no se le envió ningún mensaje', async () => {
    const { prisma, meta, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      lastOutreachLevel: null,
    });

    await service.handleReply(params);

    expect(prisma.accountingClient.update.mock.calls[0]).toMatchObject([
      { where: { id: 'c-1' }, data: { hasReplied: true } },
    ]);
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe ignorar a contactos que no están en el listado de Contadores', async () => {
    const { prisma, meta, service } = build(null);

    await service.handleReply(params);

    expect(prisma.accountingClient.update).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });
});
