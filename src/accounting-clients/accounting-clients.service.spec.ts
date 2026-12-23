import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccountingClientsService } from './accounting-clients.service';

describe('AccountingClientsService', () => {
  const buildService = () => {
    const prisma = {
      $transaction: jest.fn((queries: Promise<unknown>[]) =>
        Promise.all(queries),
      ),
      accountingClient: {
        findMany: jest
          .fn<Promise<unknown[]>, [unknown]>()
          .mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn(),
        create: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'c-1', ...args.data }),
        ),
        update: jest.fn(),
        delete: jest.fn(),
      },
    };
    const audit = { log: jest.fn() };
    const service = new AccountingClientsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { prisma, audit, service };
  };

  describe('list', () => {
    it('debe paginar y filtrar por "no respondió" y por teléfono dentro de la compañía', async () => {
      const { prisma, service } = buildService();

      const result = await service.list('tenant-1', {
        page: 3,
        pageSize: 25,
        replied: 'no',
        search: '11 1234',
      });

      const [query] = prisma.accountingClient.findMany.mock.calls[0] as [
        { skip: number; take: number; where: { OR?: unknown[] } },
      ];
      expect(query.skip).toBe(50);
      expect(query.take).toBe(25);
      expect(query.where).toMatchObject({
        tenantId: 'tenant-1',
        hasReplied: false,
      });
      expect(query.where.OR).toContainEqual({ phone: { contains: '111234' } });
      expect(result).toEqual({ items: [], total: 0, page: 3, pageSize: 25 });
    });
  });

  describe('create', () => {
    it('debe guardar el teléfono normalizado y registrar auditoría', async () => {
      const { prisma, audit, service } = buildService();

      await service.create(
        'tenant-1',
        { name: ' Estudio Pérez ', phone: '011 15 1234-5678' },
        'user-1',
      );

      expect(prisma.accountingClient.create).toHaveBeenCalledWith({
        data: {
          tenantId: 'tenant-1',
          name: 'Estudio Pérez',
          phone: '+5491112345678',
          notes: null,
          cycleMonth: expect.stringMatching(/^\d{4}-\d{2}$/) as string,
        },
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ACCOUNTING_CLIENT_CREATED' }),
      );
    });

    it('debe rechazar un teléfono inválido', async () => {
      const { service } = buildService();

      const act = service.create('tenant-1', { name: 'Juan', phone: '1234' });

      await expect(act).rejects.toThrow(BadRequestException);
    });

    it('debe rechazar un teléfono que ya existe', async () => {
      const { prisma, service } = buildService();
      prisma.accountingClient.findUnique.mockResolvedValue({ id: 'other' });

      const act = service.create('tenant-1', {
        name: 'Juan',
        phone: '11 1234 5678',
      });

      await expect(act).rejects.toThrow(ConflictException);
      expect(prisma.accountingClient.create).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('no debe borrar clientes de otra compañía', async () => {
      const { prisma, service } = buildService();
      prisma.accountingClient.findFirst.mockResolvedValue(null);

      const act = service.remove('tenant-1', 'c-9');

      await expect(act).rejects.toThrow(NotFoundException);
      expect(prisma.accountingClient.delete).not.toHaveBeenCalled();
    });
  });

  describe('resetReply', () => {
    it('debe volver Respondió a No y reiniciar el seguimiento del mes desde el inicial', async () => {
      const { prisma, audit, service } = buildService();
      prisma.accountingClient.findFirst.mockResolvedValue({ id: 'c-1' });

      await service.resetReply('tenant-1', 'c-1', 'user-1');

      expect(prisma.accountingClient.update).toHaveBeenCalledWith({
        where: { id: 'c-1' },
        data: {
          hasReplied: false,
          unansweredCount: 0,
          lastOutreachLevel: null,
          repliedAtLevel: null,
          replyOrigin: null,
        },
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ACCOUNTING_CLIENT_REPLY_RESET' }),
      );
    });

    it('no debe tocar clientes de otra compañía', async () => {
      const { prisma, service } = buildService();
      prisma.accountingClient.findFirst.mockResolvedValue(null);

      const act = service.resetReply('tenant-1', 'c-otro', 'user-1');

      await expect(act).rejects.toThrow(NotFoundException);
      expect(prisma.accountingClient.update).not.toHaveBeenCalled();
    });
  });
});
