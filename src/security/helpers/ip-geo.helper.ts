import { countryNameFromCode } from './client-ip.helper';

export interface IpGeoInfo {
  countryCode: string | null;
  countryName: string | null;
  region: string | null;
  city: string | null;
  ispOrg: string | null;
}

type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

const TIMEOUT_MS = 1500;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Tras un error (límite de ipinfo, red caída) no se reintenta la misma IP por 10 min. */
const FAILURE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;

const cache = new Map<string, { value: IpGeoInfo | null; expiresAt: number }>();

const clean = (value: unknown, max: number): string | null => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

/**
 * País, región, ciudad e ISP de una IP pública vía ipinfo.io (mismo proveedor que ERP y
 * HelpScan). `IPINFO_TOKEN` es opcional: sin token ipinfo funciona con un límite mensual menor.
 * Nunca lanza: ante cualquier error devuelve null y el evento se guarda sin geolocalización.
 */
export async function lookupIpGeo(
  ip: string,
  options: { fetchImpl?: FetchLike; token?: string; nowMs?: number } = {},
): Promise<IpGeoInfo | null> {
  const nowMs = options.nowMs ?? Date.now();
  const cached = cache.get(ip);
  if (cached && cached.expiresAt > nowMs) return cached.value;

  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const token = (options.token ?? process.env.IPINFO_TOKEN ?? '').trim();
  const url = `https://ipinfo.io/${encodeURIComponent(ip)}/json${token ? `?token=${encodeURIComponent(token)}` : ''}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let value: IpGeoInfo | null = null;
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      const code = clean(data?.country, 10)?.toUpperCase() ?? null;
      value = {
        countryCode: code,
        countryName: code ? countryNameFromCode(code) : null,
        region: clean(data?.region, 100),
        city: clean(data?.city, 100),
        ispOrg: clean(data?.org, 255),
      };
    }
  } catch {
    value = null;
  } finally {
    clearTimeout(timer);
  }

  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(ip, {
    value,
    expiresAt: nowMs + (value ? CACHE_TTL_MS : FAILURE_TTL_MS),
  });
  return value;
}

/** Solo para tests. */
export function clearIpGeoCache(): void {
  cache.clear();
}
