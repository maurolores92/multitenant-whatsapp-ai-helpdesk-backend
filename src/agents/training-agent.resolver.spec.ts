import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { resolveTrainingAgent } from './training-agent.resolver';

describe('resolveTrainingAgent', () => {
  const buildPrisma = (agent: unknown) =>
    ({
      whatsAppAgent: { findFirst: jest.fn().mockResolvedValue(agent) },
    }) as unknown as PrismaService;

  it('debe rechazar la configuración de Contadores si el módulo no existe (nunca usa Soporte Técnico)', async () => {
    const prisma = buildPrisma(null);

    const act = resolveTrainingAgent(prisma, 'tenant-1', {
      area: AgentArea.ACCOUNTING,
    });

    await expect(act).rejects.toThrow(NotFoundException);
  });

  it('debe rechazar un agente de Soporte Técnico pedido desde la configuración de Contadores', async () => {
    const prisma = buildPrisma({
      id: 'agent-1',
      area: AgentArea.TECHNICAL_SERVICE,
    });

    const act = resolveTrainingAgent(prisma, 'tenant-1', {
      agentId: 'agent-1',
      area: AgentArea.ACCOUNTING,
    });

    await expect(act).rejects.toThrow(BadRequestException);
  });

  it('debe devolver el módulo de Contadores cuando existe', async () => {
    const accountingAgent = { id: 'agent-2', area: AgentArea.ACCOUNTING };
    const prisma = buildPrisma(accountingAgent);

    const agent = await resolveTrainingAgent(prisma, 'tenant-1', {
      area: AgentArea.ACCOUNTING,
    });

    expect(agent).toBe(accountingAgent);
  });

  it('debe rechazar un agentId inexistente en lugar de usar el agente por defecto', async () => {
    const prisma = buildPrisma(null);

    const act = resolveTrainingAgent(prisma, 'tenant-1', { agentId: 'x' });

    await expect(act).rejects.toThrow(NotFoundException);
  });
});
