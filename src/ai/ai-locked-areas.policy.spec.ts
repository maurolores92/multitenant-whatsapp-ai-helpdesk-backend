import { AgentArea } from '@prisma/client';
import { isAiLockedArea } from './ai-locked-areas.policy';

describe('isAiLockedArea', () => {
  it('bloquea la IA de Cobranzas hasta definir sus reglas', () => {
    expect(isAiLockedArea(AgentArea.COLLECTIONS)).toBe(true);
  });

  it('no bloquea los demás módulos ni los registros sin área', () => {
    expect(isAiLockedArea(AgentArea.TECHNICAL_SERVICE)).toBe(false);
    expect(isAiLockedArea(AgentArea.ACCOUNTING)).toBe(false);
    expect(isAiLockedArea(AgentArea.GENERAL)).toBe(false);
    expect(isAiLockedArea(null)).toBe(false);
  });
});
