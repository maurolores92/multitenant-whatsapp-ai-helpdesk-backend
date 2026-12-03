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
  const accountingTrainer = {
    role: 'OPERATOR',
    permissions: [PERMISSIONS.MANAGE_ACCOUNTING_AI],
  };

  it('debe permitir entrenar IA Contadores con el permiso de Contadores', async () => {
    const guard = buildGuard();
    const request = {
      user: accountingTrainer,
      query: { area: AgentArea.ACCOUNTING },
    };

    const result = await guard.canActivate(contextFor(request));

    expect(result).toBe(true);
  });

  it('no debe permitir tocar la IA Técnica con el permiso de Contadores', async () => {
    const guard = buildGuard();
    const request = {
      user: accountingTrainer,
      query: { area: AgentArea.TECHNICAL_SERVICE },
    };

    const act = guard.canActivate(contextFor(request));

    await expect(act).rejects.toThrow(ForbiddenException);
  });

  it('debe usar el módulo dueño de la regla al editarla por id', async () => {
    const guard = buildGuard(AgentArea.TECHNICAL_SERVICE);
    const request = { user: accountingTrainer, params: { ruleId: 'rule-1' } };

    const act = guard.canActivate(contextFor(request));

    await expect(act).rejects.toThrow('MANAGE_TECHNICAL_AI');
  });
});
