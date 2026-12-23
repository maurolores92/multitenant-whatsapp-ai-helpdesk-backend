import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OutreachDeliveryFailureService } from './outreach-delivery-failure.service';

const buildService = (storedMessage: unknown) => {
  const prisma = {
    message: { findFirst: jest.fn().mockResolvedValue(storedMessage) },
    accountingOutreachConfig: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const service = new OutreachDeliveryFailureService(
    prisma as unknown as PrismaService,
  );
  return { prisma, service };
};

const messageOn = (area: AgentArea) => ({
  conversation: {
    agentId: 'agent-1',
    agent: { area },
    customer: { name: 'Faberi' },
  },
});

describe('OutreachDeliveryFailureService', () => {
  it('debe dejar en la última ejecución el error de un mensaje de Contadores no entregado', async () => {
    const { prisma, service } = buildService(messageOn(AgentArea.ACCOUNTING));

    const result = await service.reportFailedDelivery(
      'tenant-1',
      'wamid.1',
      'payment method',
    );

    expect(result).toBe(true);
    const [[update]] = prisma.accountingOutreachConfig.updateMany.mock
      .calls as [[{ where: object; data: { lastRunSummary: string } }]];
    expect(update.where).toEqual({ tenantId: 'tenant-1', agentId: 'agent-1' });
    expect(update.data.lastRunSummary).toBe(
      'Error: Meta no entregó el mensaje a Faberi: payment method',
    );
  });

  it('no debe registrar nada para mensajes de otro módulo', async () => {
    const { prisma, service } = buildService(
      messageOn(AgentArea.TECHNICAL_SERVICE),
    );

    const result = await service.reportFailedDelivery(
      'tenant-1',
      'wamid.1',
      'x',
    );

    expect(result).toBe(false);
    expect(prisma.accountingOutreachConfig.updateMany).not.toHaveBeenCalled();
  });

  it('no debe registrar nada si el mensaje no está guardado', async () => {
    const { prisma, service } = buildService(null);

    const result = await service.reportFailedDelivery(
      'tenant-1',
      'wamid.x',
      'x',
    );

    expect(result).toBe(false);
    expect(prisma.accountingOutreachConfig.updateMany).not.toHaveBeenCalled();
  });
});
