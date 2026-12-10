import { NotFoundException } from '@nestjs/common';
import { AccountingOptOutOrigin, AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { AccountingClientOptOutService } from './accounting-client-opt-out.service';

describe('AccountingClientOptOutService', () => {
  const build = (existing: object | null = { id: 'c-1' }) => {
    const prisma = {
      accountingClient: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockImplementation(({ data }: { data: object }) => ({
          id: 'c-1',
          name: 'Faberi',
          ...data,
        })),
      },
    };
    const audit = { log: jest.fn() };
    const notifications = { notify: jest.fn() };
    const service = new AccountingClientOptOutService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      notifications as unknown as NotificationsService,
    );
    return { prisma, audit, notifications, service };
  };

  const base = { tenantId: 'tenant-1', clientId: 'c-1' };

  it('debe registrar la baja pedida por WhatsApp, auditarla y avisar a Contadores', async () => {
    const { prisma, audit, notifications, service } = build();

    await service.setOptOut({
      ...base,
      optedOut: true,
      origin: AccountingOptOutOrigin.WHATSAPP,
    });

    const [update] = prisma.accountingClient.update.mock.calls[0] as [
      { where: object; data: { optedOutAt: unknown; optOutOrigin: unknown } },
    ];
    expect(update.where).toEqual({ id: 'c-1' });
    expect(update.data.optedOutAt).toBeInstanceOf(Date);
    expect(update.data.optOutOrigin).toBe(AccountingOptOutOrigin.WHATSAPP);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACCOUNTING_CLIENT_OPTED_OUT' }),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        area: AgentArea.ACCOUNTING,
        type: 'accounting.client_opted_out',
        title: 'Faberi pidió la baja',
      }),
    );
  });

  it('debe quitar la baja al dar de alta y auditarlo con el operador', async () => {
    const { prisma, audit, notifications, service } = build();

    await service.setOptOut({
      ...base,
      optedOut: false,
      origin: AccountingOptOutOrigin.OPERATOR,
      userId: 'user-1',
    });

    expect(prisma.accountingClient.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: { optedOutAt: null, optOutOrigin: null },
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ACCOUNTING_CLIENT_OPTED_IN',
        userId: 'user-1',
      }),
    );
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('debe lanzar NotFound si el cliente no es de la empresa', async () => {
    const { prisma, service } = build(null);

    const act = service.setOptOut({
      ...base,
      optedOut: true,
      origin: AccountingOptOutOrigin.OPERATOR,
    });

    await expect(act).rejects.toThrow(NotFoundException);
    expect(prisma.accountingClient.update).not.toHaveBeenCalled();
  });
});
