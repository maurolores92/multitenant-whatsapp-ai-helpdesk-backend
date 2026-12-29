import { AgentArea } from '@prisma/client';
import { isAiLockedArea } from './ai-locked-areas.policy';

describe('isAiLockedArea', () => {
  it('ningún módulo tiene la IA bloqueada (Cobranzas ya tiene su protocolo)', () => {
    expect(isAiLockedArea(AgentArea.COLLECTIONS)).toBe(false);
    expect(isAiLockedArea(AgentArea.TECHNICAL_SERVICE)).toBe(false);
    expect(isAiLockedArea(AgentArea.ACCOUNTING)).toBe(false);
    expect(isAiLockedArea(AgentArea.GENERAL)).toBe(false);
    expect(isAiLockedArea(null)).toBe(false);
  });
});
