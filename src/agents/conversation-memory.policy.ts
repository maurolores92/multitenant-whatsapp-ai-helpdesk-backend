import { AgentArea } from '@prisma/client';

/**
 * Módulos cuya IA trabaja con memoria de conversación: historial de las últimas N horas
 * (aiContextHours), demora de respuesta configurable (aiResponseDelaySeconds) y cierre
 * automático de la conversación atendida por la IA al vencer esa ventana.
 * Un módulo nuevo que use el mismo entrenamiento solo se agrega a esta lista.
 */
export const CONVERSATION_MEMORY_AREAS: readonly AgentArea[] = [
  AgentArea.TECHNICAL_SERVICE,
  AgentArea.ACCOUNTING,
  AgentArea.COLLECTIONS,
];

export const hasConversationMemory = (area?: AgentArea | null): boolean =>
  !!area && CONVERSATION_MEMORY_AREAS.includes(area);
