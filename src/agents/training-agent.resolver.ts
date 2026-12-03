import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ensureDefaultTechnicalAgent } from './agents.helper';

/**
 * Resuelve de forma ESTRICTA el agente (módulo) cuyo entrenamiento de IA se lee o modifica.
 *
 * A diferencia de resolveTenantAgent (usado al recibir mensajes), nunca cae por defecto
 * en el agente de Soporte Técnico cuando se pidió otro módulo: así "IA Contadores"
 * jamás puede editar el entrenamiento de Soporte Técnico por error.
 *
 * - agentId: debe existir en la compañía y, si también se indica área, pertenecer a ella.
 * - area distinta de Soporte Técnico: debe existir un módulo de esa área.
 * - Soporte Técnico o sin datos: agente principal de Soporte Técnico (comportamiento previo).
 */
export async function resolveTrainingAgent(
  prisma: PrismaService,
  tenantId: string,
  scope?: { agentId?: string; area?: AgentArea },
) {
  if (scope?.agentId) {
    const agent = await prisma.whatsAppAgent.findFirst({
      where: { id: scope.agentId, tenantId },
    });
    if (!agent) {
      throw new NotFoundException('Módulo no encontrado');
    }
    if (scope.area && agent.area !== scope.area) {
      throw new BadRequestException(
        'El módulo seleccionado no corresponde a esta configuración de IA',
      );
    }
    return agent;
  }

  if (scope?.area && scope.area !== AgentArea.TECHNICAL_SERVICE) {
    const agent = await prisma.whatsAppAgent.findFirst({
      where: { tenantId, area: scope.area },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    if (!agent) {
      throw new NotFoundException('Este módulo todavía no fue creado');
    }
    return agent;
  }

  const defaultAgent = await ensureDefaultTechnicalAgent(prisma, tenantId);
  if (!defaultAgent) {
    throw new NotFoundException('Compañía no encontrada');
  }
  return defaultAgent;
}
