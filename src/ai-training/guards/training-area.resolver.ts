import { AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { LEGACY_RECORD_AREA } from '../../auth/area-access.helper';

export interface TrainingRequestScope {
  query?: { area?: string; agentId?: string };
  params?: { ruleId?: string; itemId?: string; exampleId?: string };
}

const isAgentArea = (value?: string): value is AgentArea =>
  Boolean(value) && Object.values(AgentArea).includes(value as AgentArea);

/**
 * Módulo (área) cuyo entrenamiento de IA toca una petición, para exigir el permiso de ese módulo.
 * Orden: ?agentId (el más preciso), ?area, el dueño de la regla/conocimiento/ejemplo, o Soporte Técnico.
 */
export const resolveTrainingArea = async (
  prisma: PrismaService,
  scope: TrainingRequestScope,
): Promise<AgentArea> => {
  const { query = {}, params = {} } = scope;

  if (query.agentId) {
    const agent = await prisma.whatsAppAgent.findUnique({
      where: { id: query.agentId },
      select: { area: true },
    });
    return agent?.area ?? LEGACY_RECORD_AREA;
  }
  if (isAgentArea(query.area)) return query.area;

  const select = { agent: { select: { area: true } } };
  const owner = params.ruleId
    ? await prisma.aiRule.findUnique({ where: { id: params.ruleId }, select })
    : params.itemId
      ? await prisma.aiKnowledgeItem.findUnique({
          where: { id: params.itemId },
          select,
        })
      : params.exampleId
        ? await prisma.aiTrainingExample.findUnique({
            where: { id: params.exampleId },
            select,
          })
        : null;

  return owner?.agent?.area ?? LEGACY_RECORD_AREA;
};
