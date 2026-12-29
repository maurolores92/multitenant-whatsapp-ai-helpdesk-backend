import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { AiTrainingPermissionGuard } from './ai-training-permission.guard';

const contextFor = (request: object) =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

describe('AiTrainingPermissionGuard', () => {
  const buildGuard = (ruleArea: AgentArea | null = null) => {
    const prisma = {
      whatsAppAgent: { findUnique: jest.fn() },
      aiRule: {
        findUnique: jest
          .fn()
          .mockResolvedValue(ruleArea ? { agent: { area: ruleArea } } : null),
      },
    };
    return new AiTrainingPermissionGuard(prisma as unknown as PrismaService);
  };
  const technicalTrainer = {
    role: 'OPERATOR',
    permissions: [PERMISSIONS.MANAGE_TECHNICAL_AI],
  };
  const superAdmin = { role: 'SUPER_ADMIN', permissions: [] };

  it('debe permitir entrenar la IA Técnica con su permiso', async () => {
    const guard = buildGuard();
    const request = {
      user: technicalTrainer,
      query: { area: AgentArea.TECHNICAL_SERVICE },
    };

    const result = await guard.canActivate(contextFor(request));

    expect(result).toBe(true);
  });

  it('no debe permitir entrenar la IA Técnica sin su permiso', async () => {
    const guard = buildGuard();
    const request = {
      user: { role: 'OPERATOR', permissions: [PERMISSIONS.READ_CHATS] },
      query: { area: AgentArea.TECHNICAL_SERVICE },
    };

    const act = guard.canActivate(contextFor(request));

    await expect(act).rejects.toThrow('MANAGE_TECHNICAL_AI');
  });

  it('debe rechazar el entrenamiento de Contadores aunque sea Superadmin', async () => {
    const guard = buildGuard();
    const request = {
      user: superAdmin,
      query: { area: AgentArea.ACCOUNTING },
    };

    const act = guard.canActivate(contextFor(request));

    await expect(act).rejects.toThrow(ForbiddenException);
  });

  it('debe rechazar editar por id una regla que pertenece a Contadores', async () => {
    const guard = buildGuard(AgentArea.ACCOUNTING);
    const request = { user: technicalTrainer, params: { ruleId: 'rule-1' } };

    const act = guard.canActivate(contextFor(request));

    await expect(act).rejects.toThrow('no usa IA');
  });

  it('debe dejar pasar a Superadmin en módulos con IA', async () => {
    const guard = buildGuard(AgentArea.TECHNICAL_SERVICE);
    const request = { user: superAdmin, params: { ruleId: 'rule-1' } };

    const result = await guard.canActivate(contextFor(request));

    expect(result).toBe(true);
  });

  it('entrenar la IA de Cobranzas exige su propio permiso, no el técnico', async () => {
    const guard = buildGuard();
    const collectionsTrainer = {
      role: 'OPERATOR',
      permissions: [PERMISSIONS.MANAGE_COLLECTIONS_AI],
    };

    await expect(
      guard.canActivate(
        contextFor({
          user: collectionsTrainer,
          query: { area: AgentArea.COLLECTIONS },
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor({
          user: technicalTrainer,
          query: { area: AgentArea.COLLECTIONS },
        }),
      ),
    ).rejects.toThrow('MANAGE_COLLECTIONS_AI');
  });
});
