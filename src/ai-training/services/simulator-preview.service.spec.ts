import { NotFoundException } from '@nestjs/common';
import { TicketCategory, TicketPriority } from '@prisma/client';
import { EscalationPayloadData } from '../../ai/ai-escalation.types';
import { planEscalation } from '../../ai/escalation.planner';
import { PrismaService } from '../../prisma/prisma.service';
import { SimulatorPreviewService } from './simulator-preview.service';

jest.mock('../../ai/escalation.planner', () => ({ planEscalation: jest.fn() }));

describe('SimulatorPreviewService', () => {
  const plan = planEscalation as unknown as jest.Mock;
  const data = {
    reason: 'No imprime',
    diagnosticSummary: 'Detalle',
    priority: TicketPriority.HIGH,
  } as EscalationPayloadData;
  const build = () => {
    const customerFindFirst = jest
      .fn()
      .mockResolvedValue({ id: 'c-1', name: 'Ana', companyName: null });
    // Sin métodos de escritura: si el simulador intentara guardar algo, el test fallaría
    const prisma = {
      customer: { findFirst: customerFindFirst },
      conversation: { findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }) },
    };
    const service = new SimulatorPreviewService(
      prisma as unknown as PrismaService,
    );
    return { service, customerFindFirst };
  };

  it('debe mostrar el ticket que se crearía, sin crearlo', async () => {
    const { service } = build();
    plan.mockResolvedValue({
      category: TicketCategory.SUPPLIES,
      openTicket: null,
    });

    const result = await service.describeTicket('t1', 'c-1', data);

    expect(result).toMatchObject({
      action: 'CREATE',
      category: TicketCategory.SUPPLIES,
      summary: 'No imprime',
      customerName: 'Ana',
    });
  });

  it('debe mostrar el ticket abierto que recibiría la nota', async () => {
    const { service } = build();
    plan.mockResolvedValue({
      category: TicketCategory.SUPPLIES,
      openTicket: {
        id: 'k-1',
        category: TicketCategory.TECHNICAL_SUPPORT,
        priority: TicketPriority.LOW,
      },
    });

    const result = await service.describeTicket('t1', 'c-1', data);

    expect(result).toMatchObject({
      action: 'APPEND_NOTES',
      existingTicketId: 'k-1',
      category: TicketCategory.TECHNICAL_SUPPORT,
    });
  });

  it('debe avisar si el teléfono no es de un contacto de la empresa', async () => {
    const { service, customerFindFirst } = build();
    customerFindFirst.mockResolvedValue(null);

    const act = service.findContact('t1', '+54 9 2266 123456');

    await expect(act).rejects.toThrow(NotFoundException);
    expect(customerFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 't1',
          phone: { in: ['+5492266123456', '5492266123456'] },
        },
      }),
    );
  });
});
