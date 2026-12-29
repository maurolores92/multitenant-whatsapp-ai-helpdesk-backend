import {
  argentinaDayNumber,
  parseTimeOfDay,
  readArgentinaClock,
} from '../accounting-outreach/argentina-clock';

/** Hora predeterminada de la sincronización diaria (hora argentina). */
export const DEFAULT_COLLECTIONS_SYNC_TIME = '00:30';
const DEFAULT_SYNC_MINUTES = 30;

export interface CollectionsAutoSyncSettings {
  autoSyncEnabled: boolean;
  syncTime: string;
  lastAutoRunAt: Date | null;
}

/**
 * La sincronización automática corre una vez por día argentino, a partir de la hora elegida. Si el
 * servidor estuvo caído a esa hora, corre en la primera revisión posterior del mismo día. Un intento
 * fallido también cuenta: no se reintenta hasta el día siguiente (para eso está "Sincronizar ahora").
 */
export const isCollectionsAutoSyncDue = (
  settings: CollectionsAutoSyncSettings,
  now: Date,
): boolean => {
  if (!settings.autoSyncEnabled) return false;
  const scheduled = parseTimeOfDay(settings.syncTime) ?? DEFAULT_SYNC_MINUTES;
  const clock = readArgentinaClock(now);
  if (clock.minutes < scheduled) return false;
  return (
    !settings.lastAutoRunAt ||
    argentinaDayNumber(settings.lastAutoRunAt) < clock.dayNumber
  );
};
