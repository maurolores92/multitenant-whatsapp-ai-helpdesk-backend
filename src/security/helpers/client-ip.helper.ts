/**
 * Resolución de la IP real del cliente detrás de Cloudflare / Traefik y
 * clasificación de IPs privadas. Mismo criterio que HelpCopies ERP y HelpScan.
 */

export function normalizeIpAddress(raw?: string | null): string {
  let value = String(raw || '').trim();
  if (!value) return '127.0.0.1';
  if (value.includes(',')) value = value.split(',')[0].trim();
  if (value.startsWith('::ffff:')) value = value.slice(7);
  if (value === '::1') return '127.0.0.1';

  // IPv6 con corchetes y puerto (ej: [2800:810::1]:54321)
  const ipv6Bracket = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (ipv6Bracket) {
    value = ipv6Bracket[1];
    if (value.startsWith('::ffff:')) value = value.slice(7);
  }

  // IPv4 con puerto (ej: 190.18.10.2:54321)
  const ipv4Port = value.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (ipv4Port) value = ipv4Port[1];

  return value.slice(0, 64) || '127.0.0.1';
}

export function isPrivateOrLocalIp(rawIp?: string | null): boolean {
  const ip = normalizeIpAddress(rawIp).toLowerCase();
  if (
    ip.startsWith('127.') ||
    ip === '::1' ||
    ip === 'localhost' ||
    ip === '0.0.0.0'
  ) {
    return true;
  }
  if (
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('169.254.') ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80:')
  ) {
    return true;
  }
  const match172 = ip.match(/^172\.(\d{1,3})\./);
  if (match172) {
    const second = Number(match172[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function splitHeaderValues(raw: unknown): string[] {
  if (Array.isArray(raw))
    return raw.flatMap((entry) => splitHeaderValues(entry));
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Primera IP pública entre los headers de proxy conocidos; si no hay, la del socket. */
export function extractClientIp(req: any): string {
  const headers = req?.headers || {};
  const candidates: string[] = [
    ...splitHeaderValues(headers['cf-connecting-ip']),
    ...splitHeaderValues(headers['true-client-ip']),
    ...splitHeaderValues(headers['x-real-ip']),
    ...splitHeaderValues(headers['x-forwarded-for']),
    ...(typeof req?.ip === 'string' ? [req.ip] : []),
    ...(typeof req?.socket?.remoteAddress === 'string'
      ? [req.socket.remoteAddress]
      : []),
  ];

  for (const candidate of candidates) {
    const normalized = normalizeIpAddress(candidate);
    if (!isPrivateOrLocalIp(normalized)) return normalized;
  }
  return normalizeIpAddress(candidates[0] || '127.0.0.1');
}

const countryNames = (() => {
  try {
    return new Intl.DisplayNames(['es'], { type: 'region' });
  } catch {
    return null;
  }
})();

/**
 * País del cliente según Cloudflare (`cf-ipcountry`). Sin dependencias de
 * GeoIP: si el header no viene (acceso directo), queda sin país.
 */
export function resolveCountry(
  req: any,
  isPrivateIp: boolean,
): { countryCode: string | null; countryName: string | null } {
  if (isPrivateIp)
    return { countryCode: 'LOCAL', countryName: 'Red Local / Servidor' };
  const raw = String(req?.headers?.['cf-ipcountry'] || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{2}$/.test(raw) || raw === 'XX' || raw === 'T1') {
    return { countryCode: null, countryName: null };
  }
  let name: string | null = null;
  try {
    name = countryNames?.of(raw) ?? null;
  } catch {
    name = null;
  }
  return { countryCode: raw, countryName: name };
}
