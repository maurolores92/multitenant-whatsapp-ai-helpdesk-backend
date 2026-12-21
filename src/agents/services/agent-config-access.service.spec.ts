import { ForbiddenException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { AgentConfigAccessService } from './agent-config-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';

const buildService = (agent: { area: AgentArea } | null = null) => {
  const findFirst = jest.fn().mockResolvedValue(agent);
  const findMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    whatsAppAgent: { findFirst, findMany },
  } as unknown as PrismaService;

  return { service: new AgentConfigAccessService(prisma), findFirst, findMany };
};

const accountingOperator = {
  role: 'OPERATOR',
  areas: [AgentArea.ACCOUNTING],
  permissions: [PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP],
};

describe('AgentConfigAccessService', () => {
  describe('assertCanConfigureLine', () => {
    it('debe permitir a un operador configurar la línea de su módulo con el permiso correspondiente', async () => {
      const { service } = buildService({ area: AgentArea.ACCOUNTING });

      const result = service.assertCanConfigureLine(
        't1',
        'a1',
        accountingOperator,
      );

      await expect(result).resolves.toBeUndefined();
    });

    it('debe rechazar a un operador sin el permiso de WhatsApp del módulo', async () => {
      const { service } = buildService({ area: AgentArea.ACCOUNTING });

      const result = service.assertCanConfigureLine('t1', 'a1', {
        role: 'OPERATOR',
        areas: [AgentArea.ACCOUNTING],
        permissions: [PERMISSIONS.ACCESS_ACCOUNTING_CHATS],
      });

      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('debe rechazar la línea de un módulo que el operador no tiene asignado', async () => {
      const { service } = buildService({ area: AgentArea.TECHNICAL_SERVICE });

      const result = service.assertCanConfigureLine(
        't1',
        'a1',
        accountingOperator,
      );

      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('debe rechazar una línea que no existe en la empresa', async () => {
      const { service } = buildService(null);

      const result = service.assertCanConfigureLine(
        't1',
        'a1',
        accountingOperator,
      );

      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('debe rechazar a un administrador si no tiene el permiso de WhatsApp de ese módulo', async () => {
      const { service } = buildService({ area: AgentArea.TECHNICAL_SERVICE });

      const result = service.assertCanConfigureLine('t1', 'a1', {
        role: 'ADMIN',
        permissions: [PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP],
      });

      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('debe permitir a un administrador si tiene el permiso de WhatsApp de ese módulo', async () => {
      const { service } = buildService({ area: AgentArea.TECHNICAL_SERVICE });

      const result = service.assertCanConfigureLine('t1', 'a1', {
        role: 'ADMIN',
        permissions: [PERMISSIONS.MANAGE_TECHNICAL_WHATSAPP],
      });

      await expect(result).resolves.toBeUndefined();
    });

    it('debe permitir a un superadministrador configurar cualquier línea sin consultar el módulo', async () => {
      const { service, findFirst } = buildService(null);

      await service.assertCanConfigureLine('t1', 'a1', { role: 'SUPER_ADMIN' });

      expect(findFirst).not.toHaveBeenCalled();
    });
  });

  describe('assertCanManageModules', () => {
    it('debe rechazar que un operador cree, edite o borre módulos', () => {
      const { service } = buildService();

      const act = () => service.assertCanManageModules(accountingOperator);

      expect(act).toThrow(ForbiddenException);
    });

    it('debe permitir a un superadministrador gestionar módulos', () => {
      const { service } = buildService();

      const act = () => service.assertCanManageModules({ role: 'SUPER_ADMIN' });

      expect(act).not.toThrow();
    });
  });

  describe('canConfigureOwnLines', () => {
    it('debe depender de los permisos de WhatsApp por módulo', () => {
      const { service } = buildService();

      const withPermission = service.canConfigureOwnLines(accountingOperator);
      const withoutPermission = service.canConfigureOwnLines({
        role: 'OPERATOR',
        areas: [AgentArea.ACCOUNTING],
        permissions: [],
      });

      expect(withPermission).toBe(true);
      expect(withoutPermission).toBe(false);
    });
  });

  describe('listLinesForOperator', () => {
    it('debe enmascarar el token solo en módulos con permiso de WhatsApp y omitirlo en los demás', async () => {
      const { service, findMany } = buildService();
      findMany.mockResolvedValue([
        {
          id: 'a1',
          name: 'Contadores',
          area: AgentArea.ACCOUNTING,
          isActive: true,
          whatsappPhone: '+549111',
          whatsappStatus: 'CONNECTED',
          whatsappPhoneNumberId: 'pid-1',
          whatsappWabaId: 'waba-1',
          whatsappAccessToken: 'EAAsecret',
        },
        {
          id: 'a2',
          name: 'Soporte Técnico',
          area: AgentArea.TECHNICAL_SERVICE,
          isActive: true,
          whatsappPhone: '+549222',
          whatsappStatus: 'CONNECTED',
          whatsappPhoneNumberId: 'pid-2',
          whatsappWabaId: 'waba-2',
          whatsappAccessToken: 'EAAsecret2',
        },
      ]);

      const lines = await service.listLinesForOperator('t1', {
        role: 'OPERATOR',
        areas: [AgentArea.ACCOUNTING, AgentArea.TECHNICAL_SERVICE],
        permissions: [PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP],
      });

      expect(lines[0]).toMatchObject({
        id: 'a1',
        whatsappPhoneNumberId: 'pid-1',
        whatsappAccessToken: '••••••••',
        hasWhatsAppToken: true,
      });
      expect(lines[1]).toEqual({
        id: 'a2',
        name: 'Soporte Técnico',
        area: AgentArea.TECHNICAL_SERVICE,
        isActive: true,
        whatsappPhone: '+549222',
        whatsappStatus: 'CONNECTED',
      });
    });
  });
});
