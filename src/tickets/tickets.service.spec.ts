import { TicketCategory, TicketStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { TicketConversationCloserService } from './services/ticket-conversation-closer.service';
import { TicketsService } from './tickets.service';

jest.mock('./services/ticket-conversation-closer.service', () => ({
  TicketConversationCloserService: class {},
}));

describe('TicketsService', () => {
  describe('getTenantTickets', () => {
    const ticket = (id: string, day: number) => ({
      id,
      createdAt: new Date(2026, 0, day),
    });
    const build = () => {
      const findMany = jest
        .fn()
        .mockResolvedValueOnce([ticket('abierto-viejo', 1)])
        .mockResolvedValueOnce([ticket('cerrado', 5)]);
      const service = new TicketsService(
        { ticket: { findMany } } as unknown as PrismaService,
        {} as AuditService,
        {} as TicketConversationCloserService,
      );
      return { service, findMany };
    };

    it.each([TicketCategory.TECHNICAL_SUPPORT, TicketCategory.SUPPLIES])(
      'debe traer todos los abiertos y solo los 100 últimos cerrados (%s)',
      async (category) => {
        const { service, findMany } = build();

        const result = await service.getTenantTickets({
          tenantId: 't1',
          category,
        });

        const [[open], [closed]] = findMany.mock.calls as Array<
          [{ take?: number; where: object; orderBy?: object }]
        >;
        const closedStatuses = [
          TicketStatus.ATTENDED,
          TicketStatus.RESOLVED,
          TicketStatus.CANCELLED,
        ];
        expect(open.take).toBeUndefined();
        expect(open.where).toMatchObject({
          category,
          AND: [{ status: { notIn: closedStatuses } }],
        });
        expect(closed).toMatchObject({
          take: 100,
          orderBy: { updatedAt: 'desc' },
          where: { category, AND: [{ status: { in: closedStatuses } }] },
        });
        expect(result.map((t) => t.id)).toEqual(['cerrado', 'abierto-viejo']);
      },
    );
  });
});
