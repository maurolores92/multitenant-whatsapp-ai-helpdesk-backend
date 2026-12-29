import { SenderType } from '@prisma/client';
import {
  aiFirstResponseSeconds,
  median,
  summarizeResponseTimes,
  TimelineMessage,
} from './response-times';

const HOURS = { startMinutes: 8 * 60, endMinutes: 18 * 60 };

/** Martes 15/12/2026 a la hora argentina indicada (UTC-3) */
const at = (time: string) => new Date(`2026-12-15T${time}:00-03:00`);
const msg = (senderType: SenderType, time: string): TimelineMessage => ({
  senderType,
  createdAt: at(time),
});
const { CUSTOMER, BOT } = SenderType;

describe('median', () => {
  it('devuelve null sin datos y el valor central (o el promedio de los dos centrales)', () => {
    expect(median([])).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 20, 30, 40])).toBe(25);
  });
});

describe('aiFirstResponseSeconds', () => {
  it('mide del primer mensaje del cliente a la primera respuesta de la IA', () => {
    expect(
      aiFirstResponseSeconds([msg(CUSTOMER, '10:00'), msg(BOT, '10:01')]),
    ).toBe(60);
  });

  it('es null si la IA no respondió o no escribió el cliente', () => {
    expect(aiFirstResponseSeconds([msg(CUSTOMER, '10:00')])).toBeNull();
    expect(aiFirstResponseSeconds([msg(BOT, '10:00')])).toBeNull();
  });
});

describe('summarizeResponseTimes', () => {
  it('mide al equipo desde la derivación, solo en horario laboral, y calcula la meta', () => {
    const summary = summarizeResponseTimes(
      [
        { messages: [msg(CUSTOMER, '10:00'), msg(BOT, '10:01')] },
        { messages: [msg(CUSTOMER, '11:00'), msg(BOT, '11:01')] },
      ],
      [
        // 5 min (cumple) y 30 min (no cumple)
        { startedAt: at('10:00'), respondedAt: at('10:05') },
        { startedAt: at('11:00'), respondedAt: at('11:30') },
        // Derivada a las 17:50, respondida al otro día a las 8:05: 15 min de horario laboral (cumple)
        {
          startedAt: at('17:50'),
          respondedAt: new Date('2026-12-16T08:05:00-03:00'),
        },
      ],
      HOURS,
    );

    expect(summary.ai).toEqual({ medianSeconds: 60, count: 2 });
    expect(summary.human).toEqual({
      medianSeconds: 900,
      count: 3,
      withinTargetRate: 67,
    });
  });

  it('sin derivaciones respondidas no hay mediana ni porcentaje', () => {
    expect(summarizeResponseTimes([], [], HOURS).human).toEqual({
      medianSeconds: null,
      count: 0,
      withinTargetRate: null,
    });
  });
});
