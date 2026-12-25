import { summarizeResolution } from './resolution-times';

const created = new Date('2026-12-01T10:00:00Z');
const plusHours = (hours: number) =>
  new Date(created.getTime() + hours * 3_600_000);

describe('summarizeResolution', () => {
  it('calcula la mediana en horas y el porcentaje resuelto en el día', () => {
    expect(
      summarizeResolution([
        {
          createdAt: created,
          resolvedAt: plusHours(2),
          updatedAt: plusHours(50),
        },
        {
          createdAt: created,
          resolvedAt: plusHours(30),
          updatedAt: plusHours(30),
        },
        // Resuelto antes de guardar resolvedAt: se usa updatedAt
        { createdAt: created, resolvedAt: null, updatedAt: plusHours(5) },
      ]),
    ).toEqual({ medianHours: 5, count: 3, withinDayRate: 67 });
  });

  it('sin tickets resueltos devuelve nulls', () => {
    expect(summarizeResolution([])).toEqual({
      medianHours: null,
      count: 0,
      withinDayRate: null,
    });
  });
});
