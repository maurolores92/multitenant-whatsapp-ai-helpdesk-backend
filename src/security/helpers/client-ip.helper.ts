import { isIP } from 'net';
import { isCloudflareIp } from './cloudflare-ip-ranges';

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

export interface ResolvedClientIp {
  ip: string;
  /** true solo si el salto público más cercano es Cloudflare (sus headers cf-* son confiables). */
  viaCloudflare: boolean;
}

/**
 * IP real del cliente sin confiar en headers que el propio cliente puede inventar.
 *
 * Recorre `X-Forwarded-For` + la IP de la conexión desde el final (lo que agregaron nuestros
 * proxies: Traefik, red Docker) salteando IPs internas. El primer salto público es quien llegó
 * al servidor: si es Cloudflare se usa `cf-connecting-ip`; si no, ese salto ES el cliente y
 * `cf-connecting-ip` / `x-real-ip` / el inicio de `X-Forwarded-For` se ignoran.
 * Sin salto público (tráfico interno) se usa el criterio anterior.
 */
export function resolveClientIp(req: any): ResolvedClientIp {
  const headers = req?.headers || {};
  const chain = [
    ...splitHeaderValues(headers['x-forwarded-for']),
    ...(typeof req?.socket?.remoteAddress === 'string'
      ? [req.socket.remoteAddress]
      : []),
  ].map((entry) => normalizeIpAddress(entry));

  for (let i = chain.length - 1; i >= 0; i--) {
    const hop = chain[i];
    if (isIP(hop) === 0 || isPrivateOrLocalIp(hop)) continue;
    if (!isCloudflareIp(hop)) return { ip: hop, viaCloudflare: false };

    const cfIp = splitHeaderValues(headers['cf-connecting-ip'])
      .map((entry) => normalizeIpAddress(entry))
      .find((entry) => isIP(entry) !== 0);
    if (cfIp) return { ip: cfIp, viaCloudflare: true };
    // Sin cf-connecting-ip: Cloudflare agrega al cliente justo antes de su propio salto.
    const previous = chain
      .slice(0, i)
      .reverse()
      .find((entry) => isIP(entry) !== 0 && !isPrivateOrLocalIp(entry));
    return { ip: previous || hop, viaCloudflare: true };
  }

  return { ip: extractClientIpFromHeaders(req), viaCloudflare: false };
}

/** IP real del cliente (ver `resolveClientIp`). */
export function extractClientIp(req: any): string {
  return resolveClientIp(req).ip;
}

/** Criterio anterior: solo para tráfico interno que no pasó por Traefik. */
function extractClientIpFromHeaders(req: any): string {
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

/** Nombre del país en español a partir del código ISO (AR → Argentina). */
export function countryNameFromCode(code: string): string | null {
  try {
    return countryNames?.of(code) ?? null;
  } catch {
    return null;
  }
}

/**
 * País según el header `cf-ipcountry`, solo si el pedido llegó realmente por Cloudflare
 * (`viaCloudflare`): sin Cloudflare ese header lo puede inventar el cliente.
 */
export function resolveCountry(
  req: any,
  isPrivateIp: boolean,
  viaCloudflare = false,
): { countryCode: string | null; countryName: string | null } {
  if (isPrivateIp)
    return { countryCode: 'LOCAL', countryName: 'Red Local / Servidor' };
  if (!viaCloudflare) return { countryCode: null, countryName: null };
  const raw = String(req?.headers?.['cf-ipcountry'] || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{2}$/.test(raw) || raw === 'XX' || raw === 'T1') {
    return { countryCode: null, countryName: null };
  }
  return { countryCode: raw, countryName: countryNameFromCode(raw) };
}
