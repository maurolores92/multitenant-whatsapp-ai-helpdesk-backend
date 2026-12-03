import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AgentArea, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  PERMISSIONS,
  PermissionCode,
} from '../../auth/constants/permissions.constant';
import {
  resolveTrainingArea,
  TrainingRequestScope,
} from './training-area.resolver';

const TRAINING_PERMISSION_BY_AREA: Partial<Record<AgentArea, PermissionCode>> =
  {
    [AgentArea.ACCOUNTING]: PERMISSIONS.MANAGE_ACCOUNTING_AI,
  };

/** Permiso necesario para entrenar la IA de un módulo (Soporte Técnico y registros previos: IA Técnica). */
export const trainingPermissionFor = (area: AgentArea): PermissionCode =>
  TRAINING_PERMISSION_BY_AREA[area] ?? PERMISSIONS.MANAGE_TECHNICAL_AI;

/**
 * Exige el permiso de entrenamiento del módulo al que apunta la petición:
 * "IA Contadores" no habilita la IA Técnica ni al revés.
 */
@Injectable()
export class AiTrainingPermissionGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      TrainingRequestScope & {
        user?: { role?: string; permissions?: string[] };
      }
    >();
    const user = request.user;
    if (!user) throw new ForbiddenException('Usuario no autenticado');
    if (user.role === Role.SUPER_ADMIN) return true;

    const area = await resolveTrainingArea(this.prisma, request);
    const required = trainingPermissionFor(area);
    if (!(user.permissions ?? []).includes(required)) {
      throw new ForbiddenException(
        `Permiso denegado. Se requiere: [${required}]`,
      );
    }
    return true;
  }
}
