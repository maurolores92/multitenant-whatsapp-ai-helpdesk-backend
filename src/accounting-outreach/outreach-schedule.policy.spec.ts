import { readArgentinaClock } from './argentina-clock';
import {
  decideOutreach,
  OutreachClientState,
  OutreachScheduleSettings,
} from './outreach-schedule.policy';

/** Campaña del 1 al 4 del mes, a las 09:00 y a las 17:00 */
const SETTINGS: OutreachScheduleSettings = {
  firstSendDay: 1,
  sendDays: 4,
  sendTimes: ['09:00', '17:00'],
};

const CLIENT: OutreachClientState = {
  isActive: true,
  lastAiMessageAt: null,
  cycleMonth: '2026-12',
};

/** Hora argentina -> instante UTC (AR = UTC-3) */
const ar = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 11, day, hour + 3, minute));

const decideAt = (client: OutreachClientState, date: Date) =>
  decideOutreach(SETTINGS, client, readArgentinaClock(date));

describe('decideOutreach', () => {
  it('no debe escribirle a un cliente dado de baja', () => {
    const optedOut = { ...CLIENT, optedOutAt: ar(1, 8) };

    const decision = decideAt(optedOut, ar(1, 9));

    expect(decision).toBeNull();
  });
  it('debe enviar el mensaje inicial el primer día a partir del primer horario', () => {
    const before = decideAt(CLIENT, ar(1, 8, 59));
    const atNine = decideAt(CLIENT, ar(1, 9));

    expect(before).toBeNull();
    expect(atNine).toEqual({ kind: 'INITIAL' });
  });

  it('debe enviar la insistencia nivel 1 en el horario siguiente si no respondió', () => {
    const sentAtNine = {
      ...CLIENT,
      lastAiMessageAt: ar(1, 9, 2),
      lastOutreachLevel: 0,
    };

    const atNoon = decideAt(sentAtNine, ar(1, 12));
    const atFive = decideAt(sentAtNine, ar(1, 17));

    expect(atNoon).toBeNull();
    expect(atFive).toEqual({ kind: 'INSISTENCE', insistenceNumber: 1 });
  });

  it('no debe repetir el envío dentro del mismo horario', () => {
    const sentAtFive = { ...CLIENT, lastAiMessageAt: ar(1, 17, 1) };

    const result = decideAt(sentAtFive, ar(1, 23));

    expect(result).toBeNull();
  });

  it('debe avanzar un mensaje por horario aunque cambie el día', () => {
    const afterInsistence1 = {
      ...CLIENT,
      lastAiMessageAt: ar(1, 17),
      lastOutreachLevel: 1,
    };

    const nextMorning = decideAt(afterInsistence1, ar(2, 9));

    expect(nextMorning).toEqual({ kind: 'INSISTENCE', insistenceNumber: 2 });
  });

  it('debe seguir enviando después del 3.er mensaje: el límite son los horarios, no la cantidad', () => {
    const afterThird = {
      ...CLIENT,
      lastAiMessageAt: ar(2, 9),
      lastOutreachLevel: 2,
    };

    const result = decideAt(afterThird, ar(2, 17));

    expect(result).toEqual({ kind: 'INSISTENCE', insistenceNumber: 3 });
  });

  it('no debe escribir antes ni después de los días de campaña', () => {
    const settings = { ...SETTINGS, firstSendDay: 3 };

    const before = decideOutreach(
      settings,
      CLIENT,
      readArgentinaClock(ar(2, 10)),
    );
    const after = decideOutreach(
      settings,
      CLIENT,
      readArgentinaClock(ar(7, 10)),
    );

    expect(before).toBeNull();
    expect(after).toBeNull();
  });

  it('no debe escribirle a inactivos, a quienes ya mandaron el contador ni a clientes de otro ciclo', () => {
    const clients = [
      { ...CLIENT, isActive: false },
      { ...CLIENT, counterReceivedAt: ar(1, 10) },
      { ...CLIENT, cycleMonth: '2026-11' },
    ];

    const result = clients.map((client) => decideAt(client, ar(2, 10)));

    expect(result).toEqual([null, null, null]);
  });

  it('no debe volver a escribirle hoy a quien respondió hoy sin el contador', () => {
    const repliedToday = {
      ...CLIENT,
      hasReplied: true,
      lastAiMessageAt: ar(2, 9),
      lastOutreachLevel: 0,
      lastReplyAt: ar(2, 10),
    };

    const result = decideAt(repliedToday, ar(2, 17));

    expect(result).toBeNull();
  });

  it('debe volver a escribirle al día siguiente a quien respondió sin el contador', () => {
    const repliedYesterday = {
      ...CLIENT,
      hasReplied: true,
      lastAiMessageAt: ar(2, 9),
      lastOutreachLevel: 0,
      lastReplyAt: ar(2, 10),
    };

    const result = decideAt(repliedYesterday, ar(3, 9));

    expect(result).toEqual({ kind: 'INSISTENCE', insistenceNumber: 1 });
  });

  it('debe volver a escribirle hoy si un operador reinició "Respondió" después de su respuesta', () => {
    const resetToday = {
      ...CLIENT,
      hasReplied: false,
      lastAiMessageAt: ar(2, 9),
      lastOutreachLevel: null,
      lastReplyAt: ar(2, 10),
    };

    const result = decideAt(resetToday, ar(2, 17));

    expect(result).toEqual({ kind: 'INITIAL' });
  });
});
