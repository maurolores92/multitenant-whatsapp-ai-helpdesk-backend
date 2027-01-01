import { readArgentinaClock } from '../../accounting-outreach/argentina-clock';
import { CampaignConfig, resolveCampaignStatus } from './campaign-status';

/** Campaña del 1 al 4, a las 09:00 y 17:00 */
const CONFIG: CampaignConfig = {
  isEnabled: true,
  firstSendDay: 1,
  sendDays: 4,
  sendTimes: ['17:00', '09:00'],
  lastRunAt: null,
  lastRunSummary: null,
};

/** Hora argentina -> instante UTC (AR = UTC-3) */
const ar = (month: number, day: number, hour: number) =>
  new Date(Date.UTC(2026, month - 1, day, hour + 3));

const statusAt = (date: Date, config: CampaignConfig | null = CONFIG) =>
  resolveCampaignStatus(config, readArgentinaClock(date));

describe('resolveCampaignStatus', () => {
  it('debe indicar el próximo horario del mismo día mientras la campaña está en curso', () => {
    const result = statusAt(ar(12, 2, 10));

    expect(result.phase).toBe('RUNNING');
    expect(result.nextSendAt).toEqual(ar(12, 2, 17));
  });

  it('debe pasar al primer horario del día siguiente después del último envío del día', () => {
    const result = statusAt(ar(12, 2, 18));

    expect(result.nextSendAt).toEqual(ar(12, 3, 9));
  });

  it('debe marcar la campaña terminada y anunciar el envío del mes siguiente', () => {
    const result = statusAt(ar(12, 10, 12));

    expect(result.phase).toBe('FINISHED');
    expect(result.nextSendAt).toEqual(new Date(Date.UTC(2027, 0, 1, 12)));
  });

  it('debe pasar al primer horario del próximo día hábil salteando sábado y domingo', () => {
    const fridayStart = { ...CONFIG, firstSendDay: 4, sendDays: 4 };
    const afterFridayLastSlot = statusAt(ar(12, 4, 18), fridayStart);
    const duringWeekend = statusAt(ar(12, 5, 10), fridayStart);

    expect(afterFridayLastSlot.phase).toBe('RUNNING');
    expect(afterFridayLastSlot.nextSendAt).toEqual(ar(12, 7, 9));
    expect(duringWeekend.nextSendAt).toEqual(ar(12, 7, 9));
  });

  it('debe reconocer una campaña desactivada, sin configurar o con error', () => {
    const disabled = statusAt(ar(12, 2, 10), { ...CONFIG, isEnabled: false });
    const missing = statusAt(ar(12, 2, 10), null);
    const failing = statusAt(ar(12, 2, 10), {
      ...CONFIG,
      lastRunSummary: '0 enviados. Error: Template name does not exist',
    });

    expect(disabled).toMatchObject({ phase: 'DISABLED', nextSendAt: null });
    expect(missing.phase).toBe('NOT_CONFIGURED');
    expect(failing.hasError).toBe(true);
  });
});
