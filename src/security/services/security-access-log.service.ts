import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  isPrivateOrLocalIp,
  normalizeIpAddress,
  resolveClientIp,
  resolveCountry,
} from '../helpers/client-ip.helper';
import { IpGeoInfo, lookupIpGeo } from '../helpers/ip-geo.helper';
import { buildSecurityDetails } from '../helpers/security-details.helper';

export interface RecordSecurityEventParams {
  /** Request de Express: de acá salen IP, país y user agent. */
  request?: any;
  source: string;
  eventType: string;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  usernameAttempted?: string | null;
  message?: string | null;
  role?: string | null;
}

const RETENTION_DAYS = 30;
const MAX_ROWS = 20000;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Persiste eventos de seguridad en `security_access_logs`. Todas las escrituras
 * son "fire and forget": un error acá nunca debe afectar la request original.
 */
@Injectable()
export class SecurityAccessLogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SecurityAccessLogService.name);
  private pruneTimer: NodeJS.Timeout | null = null;
  /** Geolocalización por IP (ipinfo). En tests no sale a internet. */
  geoLookup: (ip: string) => Promise<IpGeoInfo | null> =
    process.env.NODE_ENV === 'test'
      ? async () => null
      : (ip) => lookupIpGeo(ip);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.pruneTimer = setInterval(() => void this.prune(), PRUNE_INTERVAL_MS);
    this.pruneTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
  }

  record(params: RecordSecurityEventParams): void {
    void this.persist(params).catch((err: any) =>
      this.logger.debug(
        `No se pudo registrar evento de seguridad: ${err?.message}`,
      ),
    );
  }

  async persist(params: RecordSecurityEventParams): Promise<void> {
    const client = resolveClientIp(params.request);
    const ip = normalizeIpAddress(client.ip);
    const isPrivateIp = isPrivateOrLocalIp(ip);
    const geo = resolveCountry(
      params.request,
      isPrivateIp,
      client.viaCloudflare,
    );
    const lookup = isPrivateIp
      ? null
      : await this.geoLookup(ip).catch(() => null);
    const userAgent = params.request?.headers?.['user-agent'];

    await this.prisma.securityAccessLog.create({
      data: {
        source: String(params.source || 'BACKEND').slice(0, 30),
        eventType: String(params.eventType || 'HTTP_ACCESS').slice(0, 50),
        ipAddress: ip,
        isPrivateIp,
        countryCode: geo.countryCode ?? lookup?.countryCode ?? null,
        countryName: geo.countryName ?? lookup?.countryName ?? null,
        region: lookup?.region ?? null,
        city: lookup?.city ?? null,
        ispOrg: lookup?.ispOrg ?? null,
        userAgent: userAgent ? String(userAgent).slice(0, 1000) : null,
        method: params.method
          ? String(params.method).toUpperCase().slice(0, 16)
          : null,
        path: params.path
          ? String(params.path).split('?')[0].slice(0, 500)
          : null,
        statusCode:
          params.statusCode === undefined || params.statusCode === null
            ? null
            : Number(params.statusCode),
        usernameAttempted: params.usernameAttempted
          ? String(params.usernameAttempted).slice(0, 150)
          : null,
        details: buildSecurityDetails(params.message, { role: params.role }),
      },
    });
  }

  /** Conserva 30 días y como máximo 20.000 filas. */
  async prune(nowMs = Date.now()): Promise<number> {
    try {
      const byAge = await this.prisma.securityAccessLog.deleteMany({
        where: {
          createdAt: {
            lt: new Date(nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000),
          },
        },
      });
      const cutoff = await this.prisma.securityAccessLog.findFirst({
        orderBy: { id: 'desc' },
        skip: MAX_ROWS,
        select: { id: true },
      });
      const byCount = cutoff
        ? await this.prisma.securityAccessLog.deleteMany({
            where: { id: { lte: cutoff.id } },
          })
        : { count: 0 };
      return byAge.count + byCount.count;
    } catch (err: any) {
      this.logger.warn(
        `No se pudo podar security_access_logs: ${err?.message}`,
      );
      return 0;
    }
  }
}
