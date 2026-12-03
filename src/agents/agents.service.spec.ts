import { ForbiddenException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AgentsService } from './agents.service';

const EMPTY_COUNTS = {
  conversations: 0,
  tickets: 0,
  aiRules: 0,
  aiKnowledgeItems: 0,
  aiTrainingExamples: 0,
};

describe('AgentsService', () => {
  const buildService = (agent: unknown) => {
    const prisma = {
      whatsAppAgent: {
        findFirst: jest.fn().mockResolvedValue(agent),
        delete: jest.fn(),
      },
    };
    const audit = { log: jest.fn() };
    const service = new AgentsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { prisma, service };
  };

  describe('deleteAgent', () => {
    it('debe impedir borrar un módulo con entrenamiento de IA', async () => {
      const { prisma, service } = buildService({
        id: 'agent-2',
        isDefault: false,
        area: AgentArea.ACCOUNTING,
        _count: { ...EMPTY_COUNTS, aiRules: 3 },
      });

      const act = service.deleteAgent('tenant-1', 'agent-2');

      await expect(act).rejects.toThrow(ForbiddenException);
      expect(prisma.whatsAppAgent.delete).not.toHaveBeenCalled();
    });

    it('debe impedir borrar el módulo de Soporte Técnico', async () => {
      const { prisma, service } = buildService({
        id: 'agent-1',
        isDefault: true,
        area: AgentArea.TECHNICAL_SERVICE,
        _count: EMPTY_COUNTS,
      });

      const act = service.deleteAgent('tenant-1', 'agent-1');

      await expect(act).rejects.toThrow(ForbiddenException);
      expect(prisma.whatsAppAgent.delete).not.toHaveBeenCalled();
    });

    it('debe permitir borrar un módulo vacío creado por error', async () => {
      const { prisma, service } = buildService({
        id: 'agent-3',
        isDefault: false,
        area: AgentArea.ACCOUNTING,
        name: 'Prueba',
        _count: EMPTY_COUNTS,
      });

      await service.deleteAgent('tenant-1', 'agent-3');

      expect(prisma.whatsAppAgent.delete).toHaveBeenCalledWith({
        where: { id: 'agent-3' },
      });
    });
  });

  describe('listAgentLines', () => {
    it('debe listar solo las líneas de los módulos del operador sin datos de configuración', async () => {
      const prisma = {
        whatsAppAgent: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new AgentsService(
        prisma as unknown as PrismaService,
        { log: jest.fn() } as unknown as AuditService,
      );

      await service.listAgentLines('tenant-1', [AgentArea.ACCOUNTING]);

      const query = prisma.whatsAppAgent.findMany.mock.calls[0][0];
      expect(query.where).toMatchObject({
        area: { in: [AgentArea.ACCOUNTING] },
      });
      expect(query.select).not.toHaveProperty('aiSystemPrompt');
      expect(query.select).not.toHaveProperty('whatsappAccessToken');
    });
  });
});
