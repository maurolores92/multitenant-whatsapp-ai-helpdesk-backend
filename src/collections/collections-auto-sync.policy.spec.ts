import { isCollectionsAutoSyncDue } from './collections-auto-sync.policy';

// Hora argentina = UTC-3
const at = (argentinaTime: string, day = '2026-12-29') =>
  new Date(`${day}T${argentinaTime}:00.000-03:00`);

describe('isCollectionsAutoSyncDue', () => {
  const settings = {
    autoSyncEnabled: true,
    syncTime: '06:00',
    lastAutoRunAt: null,
  };

  it('corre desde la hora elegida y no antes', () => {
    expect(isCollectionsAutoSyncDue(settings, at('05:59'))).toBe(false);
    expect(isCollectionsAutoSyncDue(settings, at('06:00'))).toBe(true);
    // Si el servidor estuvo caído a esa hora, corre en la primera revisión posterior del día
    expect(isCollectionsAutoSyncDue(settings, at('14:30'))).toBe(true);
  });

  it('corre una sola vez por día argentino', () => {
    const ranToday = { ...settings, lastAutoRunAt: at('06:00') };
    expect(isCollectionsAutoSyncDue(ranToday, at('23:59'))).toBe(false);
    expect(isCollectionsAutoSyncDue(ranToday, at('06:00', '2026-12-30'))).toBe(
      true,
    );
  });

  it('no corre si está desactivada y usa 00:30 si la hora guardada es inválida', () => {
    expect(
      isCollectionsAutoSyncDue(
        { ...settings, autoSyncEnabled: false },
        at('12:00'),
      ),
    ).toBe(false);
    const broken = { ...settings, syncTime: '25:99' };
    expect(isCollectionsAutoSyncDue(broken, at('00:29'))).toBe(false);
    expect(isCollectionsAutoSyncDue(broken, at('00:30'))).toBe(true);
  });
});
