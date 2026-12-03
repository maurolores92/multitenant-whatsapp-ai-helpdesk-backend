import { AgentArea } from '@prisma/client';
import { usesTechnicalSupportTools } from './technical-support-tools.policy';

describe('usesTechnicalSupportTools', () => {
  it('debe habilitar equipos, clientes y tickets solo para Soporte Técnico', () => {
    const areas = [
      AgentArea.TECHNICAL_SERVICE,
      AgentArea.ACCOUNTING,
      AgentArea.GENERAL,
    ];

    const result = areas.map(usesTechnicalSupportTools);

    expect(result).toEqual([true, false, false]);
  });

  it('debe tratar los registros sin área como Soporte Técnico para no alterar producción', () => {
    const result = [null, undefined].map(usesTechnicalSupportTools);

    expect(result).toEqual([true, true]);
  });
});
