import { argentinaDayNumber } from '../accounting-outreach/argentina-clock';

/** Cada cuánto se revisa si corresponde la sincronización del día (la primera revisión después de las 00:00). */
export const DAILY_SYNC_CHECK_INTERVAL_MS = 10 * 60 * 1000;

/**
 * La sincronización con el ERP corre una vez por día calendario argentino, apenas pasa la
 * medianoche. Si el servidor estuvo caído a esa hora, corre en la primera revisión del día.
 * Un intento fallido también cuenta: no se reintenta hasta el día siguiente.
 */
export const isDailySyncDue = (
  lastSyncAt: Date | null | undefined,
  now: Date,
): boolean => {
  if (!lastSyncAt) return true;
  return argentinaDayNumber(lastSyncAt) < argentinaDayNumber(now);
};
