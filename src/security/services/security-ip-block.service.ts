import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { BlockIpDto } from '../dto/security-query.dto';
import {
  isPrivateOrLocalIp,
  normalizeIpAddress,
} from '../helpers/client-ip.helper';

const CACHE_TTL_MS = 30 * 1000;

/**
 * Lista de IPs bloqueadas desde HelpCopies Monitor. Se cachea en memoria
 * (30 s) para no consultar la base en cada request.
 */
@Injectable()
export class SecurityIpBlockService {
  private readonly logger = new Logger(SecurityIpBlockService.name);
  /** ip → vencimiento en ms (null = permanente). */
  private blockedUntil = new Map<string, number | null>();
  private lastRefreshAt = 0;
  private refreshInFlight: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  isBlocked(rawIp: string, nowMs = Date.now()): boolean {
    if (nowMs - this.lastRefreshAt > CACHE_TTL_MS) void this.refreshCache();
    const ip = normalizeIpAddress(rawIp);
    if (isPrivateOrLocalIp(ip) || !this.blockedUntil.has(ip)) return false;
    const until = this.blockedUntil.get(ip);
    return until === null || until === undefined || until > nowMs;
  }

  async listBlocks() {
    const rows = await this.prisma.securityIpBlock.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return {
      data: rows.map((r) => ({
        id: r.id,
        ipAddress: r.ipAddress,
        reason: r.reason,
        blockedBy: r.blockedBy,
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async blockIp(dto: BlockIpDto) {
    const ip = normalizeIpAddress(dto.ipAddress);
    if (isPrivateOrLocalIp(ip)) {
      throw new BadRequestException(
        'No se puede bloquear una IP privada o local del servidor.',
      );
    }
    const expiresAt = dto.durationHours
      ? new Date(Date.now() + dto.durationHours * 60 * 60 * 1000)
      : null;
    const data = {
      reason: dto.reason?.trim() || 'Bloqueada desde Monitor VPS.',
      blockedBy: dto.blockedBy?.trim() || 'Monitor VPS',
      expiresAt,
    };
    const block = await this.prisma.securityIpBlock.upsert({
      where: { ipAddress: ip },
      create: { ipAddress: ip, ...data },
      update: { ...data, createdAt: new Date() },
    });
    this.blockedUntil.set(ip, expiresAt ? expiresAt.getTime() : null);
    return {
      ok: true,
      ipAddress: block.ipAddress,
      expiresAt: expiresAt?.toISOString() ?? null,
    };
  }

  async unblockIp(rawIp: string) {
    const ip = normalizeIpAddress(rawIp);
    const { count } = await this.prisma.securityIpBlock.deleteMany({
      where: { ipAddress: ip },
    });
    if (count === 0)
      throw new NotFoundException(`La IP ${ip} no está bloqueada.`);
    this.blockedUntil.delete(ip);
    return { ok: true, ipAddress: ip };
  }

  async refreshCache(): Promise<void> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      try {
        const rows = await this.prisma.securityIpBlock.findMany({
          select: { ipAddress: true, expiresAt: true },
        });
        this.blockedUntil = new Map(
          rows.map((r) => [
            normalizeIpAddress(r.ipAddress),
            r.expiresAt ? r.expiresAt.getTime() : null,
          ]),
        );
      } catch (err: any) {
        // Si la tabla todavía no existe o la DB falla, no se bloquea a nadie.
        this.logger.warn(
          `No se pudo refrescar la lista de IPs bloqueadas: ${err?.message}`,
        );
      } finally {
        this.lastRefreshAt = Date.now();
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }
}
