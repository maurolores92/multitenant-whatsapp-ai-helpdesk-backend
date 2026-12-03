import { parseTimeOfDay, readArgentinaClock } from './argentina-clock';

describe('readArgentinaClock', () => {
  it('debe usar el mes y día argentinos aunque en UTC ya sea el mes siguiente', () => {
    // 1/1/2027 01:30 UTC = 31/12/2026 22:30 en Argentina
    const result = readArgentinaClock(new Date(Date.UTC(2027, 0, 1, 1, 30)));

    expect(result).toMatchObject({
      monthKey: '2026-12',
      day: 31,
      minutes: 22 * 60 + 30,
    });
  });
});

describe('parseTimeOfDay', () => {
  it('debe aceptar solo horas HH:mm válidas', () => {
    const result = ['09:30', '23:59', '24:00', '9:30', 'hola'].map(
      parseTimeOfDay,
    );

    expect(result).toEqual([570, 1439, null, null, null]);
  });
});
