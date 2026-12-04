import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { VipContactsService } from './vip-contacts.service';

describe('VipContactsService', () => {
  const buildService = () => {
    const prisma = {
      vipContact: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn(),
        create: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'vip-1', ...args.data }),
        ),
        update: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'vip-1', ...args.data }),
        ),
        delete: jest.fn(),
      },
    };
    const audit = { log: jest.fn() };
    const service = new VipContactsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { prisma, audit, service };
  };

  describe('create', () => {
    it('debe guardar el teléfono en formato WhatsApp y registrar la auditoría', async () => {
      const { prisma, audit, service } = buildService();

      const contact = await service.create(
        'tenant-1',
        { name: '  Juan Pérez ', phone: '011 15 1234-5678' },
        'user-1',
      );

      expect(prisma.vipContact.create).toHaveBeenCalledWith({
        data: {
          tenantId: 'tenant-1',
          name: 'Juan Pérez',
          phone: '+5491112345678',
        },
      });
      expect(contact.phone).toBe('+5491112345678');
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'VIP_CONTACT_CREATED',
          userId: 'user-1',
        }),
      );
    });

    it('debe rechazar un teléfono que no es un celular argentino válido', async () => {
      const { prisma, service } = buildService();

      const action = service.create('tenant-1', {
        name: 'Juan',
        phone: '1234',
      });

      await expect(action).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.vipContact.create).not.toHaveBeenCalled();
    });

    it('debe rechazar un teléfono que ya está en la lista VIP', async () => {
      const { prisma, service } = buildService();
      prisma.vipContact.findUnique.mockResolvedValue({ id: 'vip-2' });

      const action = service.create('tenant-1', {
        name: 'Juan',
        phone: '11 1234 5678',
      });

      await expect(action).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.vipContact.create).not.toHaveBeenCalled();
    });
  });

  describe('isActiveVip', () => {
    it('debe reconocer al VIP activo aunque el número llegue en formato de Meta', async () => {
      const { prisma, service } = buildService();
      prisma.vipContact.findUnique.mockResolvedValue({ isActive: true });

      const result = await service.isActiveVip('tenant-1', '5491112345678');

      expect(result).toBe(true);
      expect(prisma.vipContact.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenantId_phone: { tenantId: 'tenant-1', phone: '+5491112345678' },
          },
        }),
      );
    });

    it('debe devolver falso si el VIP está inactivo', async () => {
      const { prisma, service } = buildService();
      prisma.vipContact.findUnique.mockResolvedValue({ isActive: false });

      const result = await service.isActiveVip('tenant-1', '+5491112345678');

      expect(result).toBe(false);
    });

    it('debe devolver falso sin consultar la base si el número no es válido', async () => {
      const { prisma, service } = buildService();

      const result = await service.isActiveVip('tenant-1', '123');

      expect(result).toBe(false);
      expect(prisma.vipContact.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('setStatus', () => {
    it('debe desactivar al VIP y auditar la baja de la restricción', async () => {
      const { prisma, audit, service } = buildService();
      prisma.vipContact.findFirst.mockResolvedValue({
        id: 'vip-1',
        tenantId: 'tenant-1',
      });

      await service.setStatus(
        'tenant-1',
        'vip-1',
        { isActive: false },
        'user-1',
      );

      expect(prisma.vipContact.update).toHaveBeenCalledWith({
        where: { id: 'vip-1' },
        data: { isActive: false },
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'VIP_CONTACT_DISABLED' }),
      );
    });
  });

  describe('remove', () => {
    it('debe lanzar NotFound si el VIP pertenece a otra compañía', async () => {
      const { prisma, service } = buildService();
      prisma.vipContact.findFirst.mockResolvedValue(null);

      const action = service.remove('tenant-1', 'vip-ajeno');

      await expect(action).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.vipContact.delete).not.toHaveBeenCalled();
    });
  });
});
