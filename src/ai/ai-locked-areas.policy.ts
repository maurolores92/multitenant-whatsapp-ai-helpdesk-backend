import { AgentArea } from '@prisma/client';

/**
 * Módulos cuya IA todavía no puede contestar a clientes: tienen pantalla de entrenamiento, pero sus reglas
 * (qué decir y cuándo) aún no están definidas. Sus chats esperan a una persona y la IA no se puede activar.
 * Hoy no hay ninguno: Cobranzas ya tiene su protocolo (collections-ai.context.ts).
 */
export const AI_LOCKED_AREAS: readonly AgentArea[] = [];

export const isAiLockedArea = (area?: AgentArea | null): boolean =>
  !!area && AI_LOCKED_AREAS.includes(area);

export const AI_LOCKED_MESSAGE =
  'La IA de este módulo todavía no se puede activar. Mientras tanto, los chats los atiende una persona.';
