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

/** Módulos sin IA: Contadores solo envía plantillas de Meta y una respuesta automática fija. */
const AREAS_WITHOUT_AI: readonly AgentArea[] = [AgentArea.ACCOUNTING];

/** Permiso para entrenar la IA de cada módulo: Cobranzas tiene el suyo; el resto (Soporte Técnico, General y registros previos) usa el técnico. */
const TRAINING_PERMISSION_BY_AREA: Partial<Record<AgentArea, PermissionCode>> =
  {
    [AgentArea.COLLECTIONS]: PERMISSIONS.MANAGE_COLLECTIONS_AI,
  };

export const trainingPermissionFor = (area: AgentArea): PermissionCode =>
  TRAINING_PERMISSION_BY_AREA[area] ?? PERMISSIONS.MANAGE_TECHNICAL_AI;

/**
 * Exige el permiso de entrenamiento de IA según el módulo al que apunta la petición.
 * Los módulos sin IA (Contadores) no tienen entrenamiento: se rechaza para todos, incluso Superadmin.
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

    const area = await resolveTrainingArea(this.prisma, request);
    if (AREAS_WITHOUT_AI.includes(area)) {
      throw new ForbiddenException(
        'El módulo Contadores no usa IA: se configura desde Envíos programados',
      );
    }
    if (user.role === Role.SUPER_ADMIN) return true;

    const required = trainingPermissionFor(area);
    if (!(user.permissions ?? []).includes(required)) {
      throw new ForbiddenException(
        `Permiso denegado. Se requiere: [${required}]`,
      );
    }
    return true;
  }
}
