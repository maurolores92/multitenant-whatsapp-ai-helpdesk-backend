import { TicketCategory, TicketReason } from '@prisma/client';
import { isSameIssue, TicketIssue } from './ticket-duplicate.policy';

describe('isSameIssue', () => {
  const jam: TicketIssue = {
    category: TicketCategory.TECHNICAL_SUPPORT,
    reason: TicketReason.MECHANICAL_FAILURE,
  };

  it.each<[string, TicketIssue, TicketIssue, boolean]>([
    ['mismo motivo sin equipo', jam, jam, true],
    [
      'otro motivo sin equipo',
      jam,
      { ...jam, reason: TicketReason.CALIBRATION_SOFTWARE },
      false,
    ],
    [
      'mismo motivo pero otro problema del ERP',
      { ...jam, problemTypeId: 'atasco' },
      { ...jam, problemTypeId: 'escaner' },
      false,
    ],
    ['el ID se informa después', jam, { ...jam, equipmentId: 'eq-1' }, true],
    [
      'mismo equipo con otra falla',
      { ...jam, equipmentId: 'eq-1' },
      { ...jam, equipmentId: 'eq-1', reason: TicketReason.ELECTRICAL_ERROR },
      true,
    ],
    [
      'otro equipo con la misma falla',
      { ...jam, equipmentId: 'eq-1' },
      { ...jam, equipmentId: 'eq-2' },
      false,
    ],
    [
      'un operador lo pasó a Insumos',
      {
        category: TicketCategory.SUPPLIES,
        reason: TicketReason.TONER_SUPPLIES,
      },
      { ...jam, reason: TicketReason.TONER_SUPPLIES },
      true,
    ],
  ])('%s', (_, open, next, expected) => {
    const result = isSameIssue(open, next);

    expect(result).toBe(expected);
  });
});
