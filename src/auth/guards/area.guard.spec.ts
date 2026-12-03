import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AgentArea } from '@prisma/client';
import { AreaGuard } from './area.guard';

const buildContext = (user: unknown): ExecutionContext =>
  ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('AreaGuard', () => {
  const buildGuard = (requiredArea?: AgentArea) => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(requiredArea),
    } as unknown as Reflector;
    return new AreaGuard(reflector);
  };

  it('debe permitir el acceso si el endpoint no exige un área', () => {
    const guard = buildGuard(undefined);

    const result = guard.canActivate(buildContext({ areas: [] }));

    expect(result).toBe(true);
  });

  it('debe permitir el acceso al usuario con el área requerida', () => {
    const guard = buildGuard(AgentArea.TECHNICAL_SERVICE);

    const result = guard.canActivate(
      buildContext({ areas: [AgentArea.TECHNICAL_SERVICE] }),
    );

    expect(result).toBe(true);
  });

  it('debe rechazar a un operador de Contadores en un endpoint de Soporte Técnico', () => {
    const guard = buildGuard(AgentArea.TECHNICAL_SERVICE);

    const act = () =>
      guard.canActivate(buildContext({ areas: [AgentArea.ACCOUNTING] }));

    expect(act).toThrow(ForbiddenException);
  });
});
