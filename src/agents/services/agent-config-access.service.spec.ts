import { ForbiddenException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { AgentConfigAccessService } from './agent-config-access.service';
import { PrismaService } from '../../prisma/prisma.service';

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
  permissions: ['MANAGE_WHATSAPP_CONFIG'],
};

describe('AgentConfigAccessService', () => {
  describe('assertCanConfigureLine', () => {
    it('debe permitir a un operador configurar la línea de su módulo', async () => {
      const { service } = buildService({ area: AgentArea.ACCOUNTING });

      const result = service.assertCanConfigureLine(
        't1',
        'a1',
        accountingOperator,
      );

      await expect(result).resolves.toBeUndefined();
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

    it('debe permitir a un administrador configurar cualquier línea sin consultar el módulo', async () => {
      const { service, findFirst } = buildService(null);

      await service.assertCanConfigureLine('t1', 'a1', { role: 'ADMIN' });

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
    it('debe depender del permiso MANAGE_WHATSAPP_CONFIG', () => {
      const { service } = buildService();

      const withPermission = service.canConfigureOwnLines(accountingOperator);
      const withoutPermission = service.canConfigureOwnLines({
        role: 'OPERATOR',
        permissions: [],
      });

      expect(withPermission).toBe(true);
      expect(withoutPermission).toBe(false);
    });
  });

  describe('listConfigurableLines', () => {
    it('debe enmascarar el token de acceso de cada línea', async () => {
      const { service, findMany } = buildService();
      findMany.mockResolvedValue([
        {
          id: 'a1',
          name: 'Contadores',
          area: AgentArea.ACCOUNTING,
          whatsappAccessToken: 'EAAsecret',
        },
      ]);

      const [line] = await service.listConfigurableLines('t1', [
        AgentArea.ACCOUNTING,
      ]);

      expect(line.whatsappAccessToken).toBe('••••••••');
      expect(line.hasWhatsAppToken).toBe(true);
    });
  });
});
