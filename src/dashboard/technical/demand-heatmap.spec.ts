import { SenderType } from '@prisma/client';
import { buildDemandHeatmap } from './demand-heatmap';

const at = (iso: string) => new Date(`${iso}-03:00`);
const customer = (iso: string) => ({
  senderType: SenderType.CUSTOMER,
  createdAt: at(iso),
});
const RANGE = {
  from: at('2026-12-01T00:00:00'),
  to: at('2027-01-01T00:00:00'),
};

describe('buildDemandHeatmap', () => {
  it('cuenta una consulta por conversación y día, en hora argentina (fila 0 = lunes)', () => {
    const heatmap = buildDemandHeatmap(
      [
        {
          id: 'c1',
          messages: [
            customer('2026-12-14T09:10:00'), // lunes 9 h
            customer('2026-12-14T09:40:00'), // mismo día: no suma
            {
              senderType: SenderType.BOT,
              createdAt: at('2026-12-14T09:41:00'),
            },
            customer('2026-12-15T21:05:00'), // martes 21 h
          ],
        },
        { id: 'c2', messages: [customer('2026-12-14T09:55:00')] }, // lunes 9 h
        { id: 'c3', messages: [customer('2026-11-30T10:00:00')] }, // fuera del rango
      ],
      RANGE,
    );

    expect(heatmap.counts[0][9]).toBe(2);
    expect(heatmap.counts[1][21]).toBe(1);
    expect(heatmap.total).toBe(3);
    expect(heatmap.peak).toEqual({ weekday: 0, hour: 9, count: 2 });
  });

  it('sin consultas no tiene pico', () => {
    expect(buildDemandHeatmap([], RANGE).peak).toBeNull();
  });
});
