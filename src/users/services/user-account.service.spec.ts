import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AgentArea, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { UserAccountService } from './user-account.service';

const ADMIN_ACTOR = {
  id: 'admin-1',
  role: Role.ADMIN,
  tenantId: 'tenant-1',
  permissions: [],
};

describe('UserAccountService', () => {
  const buildService = () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({
              id: 'user-1',
              useCustomPermissions: false,
              ...data,
            }),
          ),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({
              id: 'user-1',
              role: Role.OPERATOR,
              useCustomPermissions: false,
              ...data,
            }),
          ),
      },
      rolePermission: { findMany: jest.fn().mockResolvedValue([]) },
      userPermission: { deleteMany: jest.fn() },
    };
    const audit = { log: jest.fn() };
    const service = new UserAccountService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { prisma, service };
  };

  describe('create', () => {
    it('debe crear un operador con el módulo de Soporte Técnico', async () => {
      const { prisma, service } = buildService();
      const dto = {
        name: 'Juan',
        email: 'juan@empresa.com',
        password: 'secreto1',
        role: Role.OPERATOR,
        areas: [AgentArea.TECHNICAL_SERVICE],
      };

      await service.create(dto, ADMIN_ACTOR);

      const data = prisma.user.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        role: Role.OPERATOR,
        areas: [AgentArea.TECHNICAL_SERVICE],
        tenantId: 'tenant-1',
      });
    });

    it('debe lanzar una excepción si el operador no tiene módulos', async () => {
      const { service } = buildService();
      const dto = {
        name: 'Ana',
        email: 'ana@empresa.com',
        password: 'secreto1',
        role: Role.OPERATOR,
        areas: [],
      };

      const act = service.create(dto, ADMIN_ACTOR);

      await expect(act).rejects.toThrow(BadRequestException);
    });

    it('debe impedir que un administrador cree un superadministrador', async () => {
      const { service } = buildService();
      const dto = {
        name: 'X',
        email: 'x@empresa.com',
        password: 'secreto1',
        role: Role.SUPER_ADMIN,
      };

      const act = service.create(dto, ADMIN_ACTOR);

      await expect(act).rejects.toThrow(ForbiddenException);
    });
  });

  describe('update', () => {
    it('debe cambiar los módulos de un operador existente', async () => {
      const { prisma, service } = buildService();
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'user-1',
        email: 'juan@empresa.com',
        role: Role.OPERATOR,
        areas: [AgentArea.TECHNICAL_SERVICE],
        tenantId: 'tenant-1',
      });

      await service.update(
        'user-1',
        { areas: [AgentArea.ACCOUNTING] },
        ADMIN_ACTOR,
      );

      const data = prisma.user.update.mock.calls[0][0].data;
      expect(data.areas).toEqual({ set: [AgentArea.ACCOUNTING] });
    });

    it('debe vaciar los módulos al promover a administrador', async () => {
      const { prisma, service } = buildService();
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'user-1',
        email: 'juan@empresa.com',
        role: Role.OPERATOR,
        areas: [AgentArea.TECHNICAL_SERVICE],
        tenantId: 'tenant-1',
      });

      await service.update('user-1', { role: Role.ADMIN }, ADMIN_ACTOR);

      const data = prisma.user.update.mock.calls[0][0].data;
      expect(data).toMatchObject({ role: Role.ADMIN, areas: { set: [] } });
    });
  });
});
