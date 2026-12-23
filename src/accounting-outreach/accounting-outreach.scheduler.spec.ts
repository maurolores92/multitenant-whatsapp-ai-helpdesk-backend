import { PrismaService } from '../prisma/prisma.service';
import { AccountingOutreachScheduler } from './accounting-outreach.scheduler';
import { AccountingOutreachSenderService } from './accounting-outreach-sender.service';

// Evita cargar dependencias ESM (@nestjs/schedule, @nestjs/axios) en los tests unitarios
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));
jest.mock('./accounting-outreach-sender.service', () => ({
  AccountingOutreachSenderService: class {},
}));

const ar = (day: number, hour: number) =>
  new Date(Date.UTC(2026, 11, day, hour + 3));

const CONFIG = {
  id: 'cfg-1',
  tenantId: 'tenant-1',
  agentId: 'agent-acc',
  isEnabled: true,
  firstSendDay: 1,
  sendDays: 4,
  sendTimes: ['09:00', '17:00'],
  messages: {
    initial: {
      templateName: 'contadores_inicial',
      languageCode: 'es_AR',
      body: 'Hola {{1}}',
    },
    insistences: [
      {
        templateName: 'contadores_insistencia_1',
        languageCode: 'es_AR',
        body: 'Recordatorio',
      },
    ],
    final: { body: 'Gracias' },
  },
};

const client = (overrides: object) => ({
  id: 'c-1',
  name: 'Faberi',
  phone: '+5492266539219',
  isActive: true,
  hasReplied: false,
  unansweredCount: 0,
  lastAiMessageAt: null,
  cycleMonth: '2026-12',
  ...overrides,
});

describe('AccountingOutreachScheduler', () => {
  const build = (clients: object[], sendResult: object = { ok: true }) => {
    const prisma = {
      accountingClient: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue(clients),
      },
      accountingOutreachConfig: {
        findMany: jest.fn().mockResolvedValue([CONFIG]),
        update: jest.fn(),
      },
    };
    const sender = { sendTemplate: jest.fn().mockResolvedValue(sendResult) };
    const scheduler = new AccountingOutreachScheduler(
      prisma as unknown as PrismaService,
      sender as unknown as AccountingOutreachSenderService,
    );
    return { prisma, sender, scheduler };
  };

  it('debe reiniciar el seguimiento de los clientes al empezar un mes nuevo', async () => {
    const { prisma, scheduler } = build([]);

    await scheduler.runOnce(ar(1, 0));

    expect(prisma.accountingClient.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ cycleMonth: null }, { cycleMonth: { not: '2026-12' } }] },
      data: {
        hasReplied: false,
        counterReceivedAt: null,
        pendingMediaAt: null,
        unansweredCount: 0,
        lastOutreachLevel: null,
        repliedAtLevel: null,
        replyOrigin: null,
        cycleMonth: '2026-12',
      },
    });
  });

  it('debe enviar el mensaje inicial el primer día de campaña', async () => {
    const pending = client({ id: 'nuevo' });
    const { sender, prisma, scheduler } = build([pending]);

    await scheduler.runOnce(ar(1, 9));

    expect(sender.sendTemplate).toHaveBeenCalledWith(
      CONFIG,
      pending,
      CONFIG.messages.initial,
      0,
    );
    expect(prisma.accountingOutreachConfig.update.mock.calls[0]).toMatchObject([
      { where: { id: 'cfg-1' }, data: { lastRunSummary: '1 enviados' } },
    ]);
  });

  it('debe enviar la insistencia nivel 1 en el horario siguiente solo a quien no recibió el envío de ese horario', async () => {
    const pending = client({
      id: 'pendiente',
      unansweredCount: 1,
      lastAiMessageAt: ar(1, 17),
      lastOutreachLevel: 0,
    });
    const alreadySent = client({
      id: 'ya-enviado',
      unansweredCount: 2,
      lastAiMessageAt: ar(2, 9),
      lastOutreachLevel: 1,
    });
    const { sender, scheduler } = build([pending, alreadySent]);

    await scheduler.runOnce(ar(2, 10));

    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    expect(sender.sendTemplate).toHaveBeenCalledWith(
      CONFIG,
      pending,
      CONFIG.messages.insistences[0],
      1,
    );
  });

  it('debe cortar la tanda ante un error de Meta para no repetirlo con cada cliente', async () => {
    const { sender, prisma, scheduler } = build(
      [client({ id: 'a' }), client({ id: 'b' })],
      { ok: false, error: 'Template name does not exist' },
    );

    await scheduler.runOnce(ar(3, 10));

    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    const [[updateArgs]] = prisma.accountingOutreachConfig.update.mock
      .calls as [[{ data: { lastRunSummary: string } }]];
    expect(updateArgs.data.lastRunSummary).toBe(
      '0 enviados. Error: Meta rechazó el envío a Faberi: Template name does not exist',
    );
  });

  it('debe seguir con los demás módulos si uno falla de forma inesperada', async () => {
    const pending = client({ id: 'nuevo' });
    const { sender, prisma, scheduler } = build([pending]);
    const otherConfig = { ...CONFIG, id: 'cfg-2', tenantId: 'tenant-2' };
    prisma.accountingOutreachConfig.findMany.mockResolvedValue([
      CONFIG,
      otherConfig,
    ]);
    prisma.accountingClient.findMany
      .mockRejectedValueOnce(new Error('conexión perdida'))
      .mockResolvedValueOnce([pending]);

    await scheduler.runOnce(ar(1, 9));

    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    expect(sender.sendTemplate).toHaveBeenCalledWith(
      otherConfig,
      pending,
      CONFIG.messages.initial,
      0,
    );
    const summaries = prisma.accountingOutreachConfig.update.mock.calls.map(
      ([args]: [
        { where: { id: string }; data: { lastRunSummary: string } },
      ]) => [args.where.id, args.data.lastRunSummary],
    );
    expect(summaries).toEqual([
      ['cfg-1', '0 enviados. Error: Falla inesperada: conexión perdida'],
      ['cfg-2', '1 enviados'],
    ]);
  });

  it('no debe enviar nada antes del día y la hora configurados', async () => {
    const { sender, scheduler } = build([client({})]);

    await scheduler.runOnce(ar(1, 8));

    expect(sender.sendTemplate).not.toHaveBeenCalled();
  });
});
