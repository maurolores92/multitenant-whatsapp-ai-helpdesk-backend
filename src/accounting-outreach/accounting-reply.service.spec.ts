import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingClientOptOutService } from '../accounting-clients/services/accounting-client-opt-out.service';
import { AccountingCounterService } from '../accounting-clients/services/accounting-counter.service';
import { AccountingReplyService } from './accounting-reply.service';
import { CounterPhotoReader } from './counter-photo.reader';
import { OPT_IN_CONFIRMATION, OPT_OUT_CONFIRMATION } from './opt-out-keyword';

jest.mock('../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));
jest.mock(
  '../accounting-clients/services/accounting-client-opt-out.service',
  () => ({ AccountingClientOptOutService: class {} }),
);
jest.mock('../accounting-clients/services/accounting-counter.service', () => ({
  AccountingCounterService: class {},
}));
jest.mock('./counter-photo.reader', () => ({ CounterPhotoReader: class {} }));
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
          messages: { final: { body: 'Gracias {{1}}, contador {{contador}}' } },
        }),
      },
    };
    const meta = {
      sendTextMessage: jest
        .fn()
        .mockResolvedValue({ whatsappMessageId: 'wamid-1' }),
    };
    const optOut = { setOptOut: jest.fn() };
    const counters = {
      addCounters: jest.fn(),
      findPreviousCounters: jest
        .fn<Promise<{ values: number[]; monthsAgo: number } | null>, []>()
        .mockResolvedValue(null),
    };
    const photoReader = {
      read: jest.fn<Promise<number[]>, [unknown]>().mockResolvedValue([]),
    };
    const service = new AccountingReplyService(
      prisma as unknown as PrismaService,
      meta as unknown as MetaCloudApiService,
      optOut as unknown as AccountingClientOptOutService,
      counters as unknown as AccountingCounterService,
      photoReader as unknown as CounterPhotoReader,
    );
    return { prisma, meta, optOut, counters, photoReader, service };
  };
  const params = {
    tenantId: 'tenant-1',
    agentId: 'agent-acc',
    phone: '+5492266539219',
  };

  it('debe guardar el contador que manda el cliente y confirmárselo', async () => {
    const { prisma, meta, counters, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      lastOutreachLevel: 0,
    });

    await service.handleReply({ ...params, text: 'El contador es 45.320' });

    expect(prisma.accountingClient.update.mock.calls[0]).toMatchObject([
      { where: { id: 'c-1' }, data: { hasReplied: true, unansweredCount: 0 } },
    ]);
    expect(counters.addCounters).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      clientId: 'c-1',
      values: [45320],
      source: 'WHATSAPP',
    });
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Gracias Faberi, contador 45.320' }),
    );
  });

  it('debe guardar varios contadores de un mismo mensaje', async () => {
    const { counters, meta, service } = build({
      id: 'c-1',
      name: 'Faberi',
      cycleMonth: '2026-12',
    });

    await service.handleReply({
      ...params,
      text: 'Equipo 1: 12.004 y equipo 2: 850',
    });

    expect(counters.addCounters).toHaveBeenCalledWith(
      expect.objectContaining({ values: [12004, 850] }),
    );
    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Gracias Faberi, contador 12.004 y 850',
      }),
    );
  });

  it('no debe contestar si responde sin el contador, pero sí marcar que respondió', async () => {
    const { prisma, meta, counters, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      lastOutreachLevel: 1,
    });

    await service.handleReply({ ...params, text: 'Hola, mañana te lo paso' });

    expect(prisma.accountingClient.update.mock.calls[0]).toMatchObject([
      { data: { hasReplied: true } },
    ]);
    expect(counters.addCounters).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe dejar la foto para revisar sin contestar ni guardar contador', async () => {
    const { prisma, meta, counters, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      lastOutreachLevel: 0,
    });

    await service.handleReply({
      ...params,
      text: '[Imagen enviada por el cliente]',
      mediaType: 'image/jpeg',
    });

    const [[updateArgs]] = prisma.accountingClient.update.mock.calls as [
      [{ data: { hasReplied: boolean; pendingMediaAt?: Date } }],
    ];
    expect(updateArgs.data.hasReplied).toBe(true);
    expect(updateArgs.data.pendingMediaAt).toBeInstanceOf(Date);
    expect(counters.addCounters).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe dejar por revisar un contador menor que el anterior, sin confirmarlo', async () => {
    const { meta, counters, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
    });
    counters.findPreviousCounters.mockResolvedValue({
      values: [45320],
      monthsAgo: 1,
    });

    await service.handleReply({ ...params, text: 'El contador es 4532' });

    const [[args]] = counters.addCounters.mock.calls as [
      [{ values: number[]; reviewReason?: string }],
    ];
    expect(args.values).toEqual([4532]);
    expect(args.reviewReason).toBe('Es menor que el contador anterior');
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe dejar como sugerencia por revisar el contador que la IA lee de la foto', async () => {
    const { meta, counters, photoReader, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
    });
    photoReader.read.mockResolvedValue([45320]);

    await service.handleReply({
      ...params,
      text: '[Imagen enviada por el cliente]',
      mediaType: 'image/jpeg',
      mediaUrl: 'data:image/jpeg;base64,AAAA',
    });

    const [[args]] = counters.addCounters.mock.calls as [
      [{ values: number[]; source: string; reviewReason?: string }],
    ];
    expect(args.values).toEqual([45320]);
    expect(args.source).toBe('AI_PHOTO');
    expect(args.reviewReason).toContain('Leído de la foto por la IA');
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('no debe llamar a la IA con documentos', async () => {
    const { photoReader, counters, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
    });

    await service.handleReply({
      ...params,
      text: '[Documento: contadores.pdf]',
      mediaType: 'application/pdf',
      mediaUrl: 'data:application/pdf;base64,AAAA',
    });

    expect(photoReader.read).not.toHaveBeenCalled();
    expect(counters.addCounters).not.toHaveBeenCalled();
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
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe guardar el contador de un cliente dado de baja, pero sin contestarle', async () => {
    const { prisma, meta, optOut, counters, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      optedOutAt: new Date('2026-11-02T12:00:00Z'),
    });

    await service.handleReply({ ...params, text: 'El contador es 45320' });

    expect(prisma.accountingClient.update).toHaveBeenCalled();
    expect(counters.addCounters).toHaveBeenCalled();
    expect(optOut.setOptOut).not.toHaveBeenCalled();
    expect(meta.sendTextMessage).not.toHaveBeenCalled();
  });

  it('debe tratar ALTA como una respuesta común si el cliente no estaba dado de baja', async () => {
    const { prisma, meta, optOut, service } = build({
      id: 'c-1',
      name: 'Faberi',
      hasReplied: false,
      cycleMonth: '2026-12',
      lastOutreachLevel: 0,
    });

    await service.handleReply({ ...params, text: 'alta' });

    expect(optOut.setOptOut).not.toHaveBeenCalled();
    expect(prisma.accountingClient.update.mock.calls[0]).toMatchObject([
      { data: { hasReplied: true } },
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
