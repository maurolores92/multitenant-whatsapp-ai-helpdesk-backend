import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AgentArea } from '@prisma/client';
import { AREA_KEY } from '../decorators/require-area.decorator';

@Injectable()
export class AreaGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredArea = this.reflector.getAllAndOverride<
      AgentArea | undefined
    >(AREA_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredArea) {
      return true;
    }

    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: { areas?: AgentArea[] } }>();
    const userAreas = user?.areas ?? [];

    if (!userAreas.includes(requiredArea)) {
      throw new ForbiddenException('No tenés acceso a este módulo');
    }

    return true;
  }
}
