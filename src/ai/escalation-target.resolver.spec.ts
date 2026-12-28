import { PrismaService } from '../prisma/prisma.service';
import { findEquipmentAndClientByCode } from './ai-prompt.helper';
import { resolveEscalationTarget } from './escalation-target.resolver';

jest.mock('./ai-prompt.helper', () => ({
  findEquipmentAndClientByCode: jest.fn(),
}));

describe('resolveEscalationTarget', () => {
  const findByCode = findEquipmentAndClientByCode as unknown as jest.Mock;
  const match = (id: string) => ({
    equipmentId: id,
    customer: { customerId: `cliente-${id}` },
  });
  const build = (equipment: object | null = null) => {
    const findFirst = jest.fn().mockResolvedValue(equipment);
    return {
      findFirst,
      prisma: { equipment: { findFirst } } as unknown as PrismaService,
    };
  };

  beforeEach(() => findByCode.mockReset());

  it.each([[null], [undefined], [''], ['null'], [{}]])(
    'debe dejar el ticket a nombre del contacto si la IA no confirmó equipo (%p)',
    async (confirmed) => {
      const { prisma, findFirst } = build();

      const result = await resolveEscalationTarget(prisma, 't1', confirmed);

      expect(result).toEqual({});
      expect(findFirst).not.toHaveBeenCalled();
    },
  );

  it('debe usar el equipo confirmado, buscado solo dentro de la empresa', async () => {
    const { prisma, findFirst } = build({ id: 'eq-1', customerId: 'c-1' });

    const result = await resolveEscalationTarget(prisma, 't1', 'eq-1');

    expect(result).toEqual({ equipmentId: 'eq-1', customerId: 'c-1' });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'eq-1', tenantId: 't1' } }),
    );
  });

  it('debe aceptar un código que corresponde a un solo equipo', async () => {
    const { prisma } = build();
    findByCode.mockResolvedValue({ matches: [match('eq-1')] });

    const result = await resolveEscalationTarget(prisma, 't1', 4471);

    expect(result).toEqual({
      equipmentId: 'eq-1',
      customerId: 'cliente-eq-1',
    });
  });

  it('no debe elegir un equipo si el código es ambiguo', async () => {
    const { prisma } = build();
    findByCode.mockResolvedValue({ matches: [match('eq-1'), match('eq-2')] });

    const result = await resolveEscalationTarget(prisma, 't1', '4471');

    expect(result).toEqual({});
  });
});
