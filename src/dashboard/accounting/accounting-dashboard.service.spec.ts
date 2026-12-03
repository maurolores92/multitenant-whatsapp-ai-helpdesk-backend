import { AccountingReplyOrigin } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountingDashboardService } from './accounting-dashboard.service';

const SUPER_ADMIN = { role: 'SUPER_ADMIN', permissions: [] };

describe('AccountingDashboardService', () => {
  const build = () => {
    const accountingClient = {
      count: jest.fn().mockResolvedValue(60),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockImplementation(({ by }: { by: string[] }) =>
        Promise.resolve(
          by[0] === 'replyOrigin'
            ? [
                {
                  replyOrigin: AccountingReplyOrigin.IMPORT,
                  _count: { _all: 55 },
                },
                {
                  replyOrigin: AccountingReplyOrigin.WHATSAPP,
                  _count: { _all: 2 },
                },
              ]
            : [],
        ),
      ),
    };
    const empty = {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    const prisma = {
      accountingClient,
      accountingOutreachConfig: empty,
      conversation: empty,
      whatsAppAgent: empty,
    };
    const service = new AccountingDashboardService(
      prisma as unknown as PrismaService,
    );
    return { accountingClient, service };
  };

  it('debe separar las respuestas importadas del Excel de las recibidas por WhatsApp', async () => {
    const { service } = build();

    const result = await service.getSummary('tenant-1', SUPER_ADMIN);

    expect(result.campaign?.clients).toMatchObject({
      replied: 57,
      repliedViaWhatsApp: 2,
      repliedImported: 55,
    });
  });

  it('debe contar como respuestas de hoy y por nivel solo las recibidas por WhatsApp', async () => {
    const { accountingClient, service } = build();

    await service.getSummary('tenant-1', SUPER_ADMIN);

    const levelQuery = accountingClient.groupBy.mock.calls.find(
      ([args]: [{ by: string[] }]) => args.by[0] === 'repliedAtLevel',
    ) as [{ where: object }];
    const todayQuery = accountingClient.findMany.mock.calls[0] as [
      { where: object },
    ];
    expect(levelQuery[0].where).toMatchObject({
      replyOrigin: AccountingReplyOrigin.WHATSAPP,
    });
    expect(todayQuery[0].where).toMatchObject({
      replyOrigin: AccountingReplyOrigin.WHATSAPP,
    });
  });
});
