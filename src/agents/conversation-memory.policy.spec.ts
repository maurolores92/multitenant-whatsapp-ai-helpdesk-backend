import { AgentArea } from '@prisma/client';
import { hasConversationMemory } from './conversation-memory.policy';

describe('hasConversationMemory', () => {
  it('debe activar la memoria para Soporte Técnico y Contadores', () => {
    const areas = [AgentArea.TECHNICAL_SERVICE, AgentArea.ACCOUNTING];

    const result = areas.map(hasConversationMemory);

    expect(result).toEqual([true, true]);
  });

  it('debe desactivarla para un agente general o sin área', () => {
    const areas = [AgentArea.GENERAL, null, undefined];

    const result = areas.map(hasConversationMemory);

    expect(result).toEqual([false, false, false]);
  });
});
