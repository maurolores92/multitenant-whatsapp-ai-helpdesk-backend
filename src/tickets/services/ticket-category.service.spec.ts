import { NotFoundException } from '@nestjs/common';
import { TicketCategory, TicketReason } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TicketsService } from '../tickets.service';
import { TicketCategoryService } from './ticket-category.service';

jest.mock('../tickets.service', () => ({ TicketsService: class {} }));

describe('TicketCategoryService', () => {
  const build = () => {
    const update = jest.fn().mockResolvedValue({ id: 'k-1' });
    const getTicketById = jest
      .fn()
      .mockResolvedValue({ id: 'k-1', reason: TicketReason.OTHER });
    const log = jest.fn();
    const service = new TicketCategoryService(
      { ticket: { update } } as unknown as PrismaService,
      { getTicketById } as unknown as TicketsService,
      { log } as unknown as AuditService,
    );
    const move = (from: TicketCategory) =>
      service.move({
        tenantId: 't1',
        ticketId: 'k-1',
        from,
        actorUserId: 'user-1',
      });
    return { move, update, getTicketById, log };
  };

  it('debe pasar a Insumos y registrar quién lo movió', async () => {
    const { move, update, log } = build();

    await move(TicketCategory.TECHNICAL_SUPPORT);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          category: TicketCategory.SUPPLIES,
          reason: TicketReason.TONER_SUPPLIES,
        },
      }),
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'TICKET_CATEGORY_CHANGED',
      }),
    );
  });

  it('debe pasar a Soporte Técnico conservando el motivo', async () => {
    const { move, update } = build();

    await move(TicketCategory.SUPPLIES);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { category: TicketCategory.TECHNICAL_SUPPORT },
      }),
    );
  });

  it('no debe mover un ticket de otra empresa o de otra pantalla', async () => {
    const { move, update, getTicketById } = build();
    getTicketById.mockRejectedValue(new NotFoundException());

    const act = move(TicketCategory.SUPPLIES);

    await expect(act).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });
});
