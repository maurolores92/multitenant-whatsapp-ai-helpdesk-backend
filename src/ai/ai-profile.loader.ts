import { PrismaService } from '../prisma/prisma.service';
import { argentinaDate } from './business-calendar';

const TRAINING_INCLUDE = {
  aiRules: { where: { isActive: true }, orderBy: { priority: 'asc' as const } },
  aiKnowledgeItems: { where: { isActive: true } },
  aiTrainingExamples: { where: { isApproved: true }, take: 5 },
};

/**
 * Configuración y entrenamiento con los que responde la IA de una línea; lo que la línea no define sale de la
 * empresa. La usan WhatsApp y el simulador, para que respondan igual. null si la empresa no existe.
 */
export const loadAiProfile = async (
  prisma: PrismaService,
  params: { tenantId: string; agentId?: string; isTechnical: boolean },
) => {
  const { tenantId, agentId, isTechnical } = params;
  const [tenant, agent] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        ...TRAINING_INCLUDE,
        // Si hoy es feriado, trae el de hoy
        companyHolidays: {
          where: { date: argentinaDate() },
          select: { name: true },
        },
        problemTypes: isTechnical
          ? { where: { isActive: true }, orderBy: { name: 'asc' } }
          : false,
      },
    }),
    agentId
      ? prisma.whatsAppAgent.findUnique({
          where: { id: agentId },
          include: TRAINING_INCLUDE,
        })
      : Promise.resolve(null),
  ]);
  if (!tenant) return null;
  if (!agent) return { ai: tenant, agent };

  return {
    agent,
    ai: {
      ...tenant,
      aiEnabled: agent.aiEnabled,
      geminiApiKey: agent.geminiApiKey ?? tenant.geminiApiKey,
      geminiModel: agent.geminiModel || tenant.geminiModel,
      aiTemperature: agent.aiTemperature ?? tenant.aiTemperature,
      aiSystemPrompt: agent.aiSystemPrompt ?? tenant.aiSystemPrompt,
      aiRules: agent.aiRules,
      aiKnowledgeItems: agent.aiKnowledgeItems,
      aiTrainingExamples: agent.aiTrainingExamples,
    },
  };
};
