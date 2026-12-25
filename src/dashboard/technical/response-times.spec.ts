import { SenderType } from '@prisma/client';
import {
  aiFirstResponseSeconds,
  humanFirstResponse,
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
const { CUSTOMER, BOT, AGENT } = SenderType;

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

describe('humanFirstResponse', () => {
  it('mide desde la derivación (último mensaje de la IA antes del operador)', () => {
    const result = humanFirstResponse([
      msg(CUSTOMER, '10:00'),
      msg(BOT, '10:01'),
      msg(CUSTOMER, '10:03'),
      msg(BOT, '10:05'),
      msg(AGENT, '10:15'),
    ]);
    expect(result).toEqual({ seconds: 600, startedAt: at('10:05') });
  });

  it('si la IA no intervino, mide desde el primer mensaje del cliente', () => {
    expect(
      humanFirstResponse([msg(CUSTOMER, '10:00'), msg(AGENT, '10:02')])
        ?.seconds,
    ).toBe(120);
  });

  it('es null sin operador o si el operador escribió primero', () => {
    expect(humanFirstResponse([msg(CUSTOMER, '10:00')])).toBeNull();
    expect(humanFirstResponse([msg(AGENT, '10:00')])).toBeNull();
  });
});

describe('summarizeResponseTimes', () => {
  it('separa las derivaciones fuera de horario y calcula el cumplimiento de la meta', () => {
    const summary = summarizeResponseTimes(
      [
        // En horario: 5 min (cumple) y 30 min (no cumple)
        {
          messages: [
            msg(CUSTOMER, '10:00'),
            msg(BOT, '10:00'),
            msg(AGENT, '10:05'),
          ],
        },
        {
          messages: [
            msg(CUSTOMER, '11:00'),
            msg(BOT, '11:01'),
            msg(AGENT, '11:31'),
          ],
        },
        // Fuera de horario: derivado a las 20:00, atendido a las 21:00
        {
          messages: [
            msg(CUSTOMER, '19:59'),
            msg(BOT, '20:00'),
            msg(AGENT, '21:00'),
          ],
        },
      ],
      HOURS,
    );

    expect(summary.ai).toEqual({ medianSeconds: 60, count: 3 });
    expect(summary.human).toEqual({
      medianSeconds: 1050,
      count: 2,
      withinTargetRate: 50,
      offHoursCount: 1,
      offHoursMedianSeconds: 3600,
    });
  });
});
