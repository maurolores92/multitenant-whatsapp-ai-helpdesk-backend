import { AgentArea } from '@prisma/client';

/**
 * Módulos cuya IA todavía no puede contestar a clientes: tienen pantalla de entrenamiento, pero sus reglas
 * (qué decir y cuándo) aún no están definidas. Sus chats esperan a una persona y la IA no se puede activar.
 * Cobranzas sale de esta lista cuando se definan las reglas de cobro.
 */
export const AI_LOCKED_AREAS: readonly AgentArea[] = [AgentArea.COLLECTIONS];

export const isAiLockedArea = (area?: AgentArea | null): boolean =>
  !!area && AI_LOCKED_AREAS.includes(area);

export const AI_LOCKED_MESSAGE =
  'La IA de Cobranzas se activa cuando estén definidas las reglas de cobro. Mientras tanto, los chats los atiende una persona.';
