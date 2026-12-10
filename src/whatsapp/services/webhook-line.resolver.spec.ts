import { AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ensureDefaultTechnicalAgent } from '../../agents/agents.helper';
import { WebhookLineResolver } from './webhook-line.resolver';

jest.mock('../../agents/agents.helper', () => ({
  ensureDefaultTechnicalAgent: jest.fn(),
}));

const activeTenant = { id: 'tenant-1', isActive: true };
const technicalAgent = {
  id: 'agent-1',
  name: 'Servicio Técnico',
  area: AgentArea.TECHNICAL_SERVICE,
  isActive: true,
};

const buildResolver = (
  options: {
    agent?: unknown;
    legacyTenant?: unknown;
    defaultAgent?: unknown;
  } = {},
) => {
  jest
    .mocked(ensureDefaultTechnicalAgent)
    .mockResolvedValue((options.defaultAgent ?? null) as never);
  const prisma = {
    whatsAppAgent: {
      findUnique: jest.fn().mockResolvedValue(options.agent ?? null),
    },
    tenant: {
      findUnique: jest.fn().mockResolvedValue(options.legacyTenant ?? null),
      findFirst: jest.fn(),
    },
  };

  return {
    resolver: new WebhookLineResolver(prisma as unknown as PrismaService),
    prisma,
  };
};

describe('WebhookLineResolver', () => {
  it('debe devolver la línea y la empresa del número registrado', async () => {
    const { resolver } = buildResolver({
      agent: { ...technicalAgent, tenant: activeTenant },
    });

    const line = await resolver.resolve('phone-id-1');

    expect(line).toEqual({ tenant: activeTenant, agent: technicalAgent });
  });

  it('debe descartar un número no registrado sin asignarlo a otra empresa', async () => {
    const { resolver, prisma } = buildResolver();

    const line = await resolver.resolve('phone-id-desconocido');

    expect(line).toBeNull();
    expect(prisma.tenant.findFirst).not.toHaveBeenCalled();
  });

  it('debe descartar el aviso de una línea inactiva', async () => {
    const { resolver } = buildResolver({
      agent: { ...technicalAgent, isActive: false, tenant: activeTenant },
    });

    const line = await resolver.resolve('phone-id-1');

    expect(line).toBeNull();
  });

  it('debe descartar el aviso de una empresa inactiva', async () => {
    const { resolver } = buildResolver({
      agent: {
        ...technicalAgent,
        tenant: { ...activeTenant, isActive: false },
      },
    });

    const line = await resolver.resolve('phone-id-1');

    expect(line).toBeNull();
  });

  it('debe resolver un número guardado solo en la empresa (compatibilidad) con su línea técnica', async () => {
    const { resolver } = buildResolver({
      legacyTenant: activeTenant,
      defaultAgent: technicalAgent,
    });

    const line = await resolver.resolve('phone-id-legacy');

    expect(line).toEqual({ tenant: activeTenant, agent: technicalAgent });
  });
});
