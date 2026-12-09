import { Prisma } from '@prisma/client';
import { QueryAccessLogsDto } from '../dto/security-query.dto';

export function hasCursor(query: QueryAccessLogsDto): boolean {
  return query.sinceId !== undefined && query.sinceId !== null;
}

/** WHERE de `/security/access-logs` (filtros + cursor opcional `sinceId`). */
export function buildAccessLogsWhere(
  query: QueryAccessLogsDto,
): Prisma.SecurityAccessLogWhereInput {
  const and: Prisma.SecurityAccessLogWhereInput[] = [];

  if (query.onlyPublic === 'true') and.push({ isPrivateIp: false });

  const statusGroup = String(query.statusGroup || '')
    .trim()
    .toUpperCase();
  if (statusGroup === 'ERRORS') {
    and.push({ OR: [{ statusCode: { gte: 400 } }, { statusCode: 0 }] });
  } else if (statusGroup === '5XX') {
    and.push({ OR: [{ statusCode: { gte: 500 } }, { statusCode: 0 }] });
  } else if (statusGroup === '4XX') {
    and.push({ statusCode: { gte: 400, lt: 500 } });
  }

  if (query.countryCode?.trim()) {
    and.push({ countryCode: query.countryCode.trim().toUpperCase() });
  }

  const term = query.search?.trim();
  if (term) {
    const contains = { contains: term, mode: 'insensitive' as const };
    and.push({
      OR: [
        { ipAddress: contains },
        { path: contains },
        { usernameAttempted: contains },
        { details: contains },
        { countryName: contains },
      ],
    });
  }

  if (hasCursor(query)) and.push({ id: { gt: Number(query.sinceId) } });

  return and.length > 0 ? { AND: and } : {};
}

/** Con cursor se lee en orden ascendente por id para no perder eventos en ráfagas. */
export function buildAccessLogsOrder(
  query: QueryAccessLogsDto,
): Prisma.SecurityAccessLogOrderByWithRelationInput[] {
  if (hasCursor(query)) return [{ id: 'asc' }];
  return [{ createdAt: 'desc' }, { id: 'desc' }];
}

export function mapAccessLogRow(row: any) {
  return {
    id: Number(row.id),
    source: row.source,
    eventType: row.eventType,
    ipAddress: row.ipAddress,
    isPrivateIp: Boolean(row.isPrivateIp),
    countryCode: row.countryCode ?? null,
    countryName: row.countryName ?? null,
    region: row.region ?? null,
    city: row.city ?? null,
    ispOrg: row.ispOrg ?? null,
    userAgent: row.userAgent ?? null,
    method: row.method ?? null,
    path: row.path ?? null,
    statusCode:
      row.statusCode !== undefined && row.statusCode !== null
        ? Number(row.statusCode)
        : null,
    usernameAttempted: row.usernameAttempted ?? null,
    details: row.details ?? null,
    createdAt: new Date(row.createdAt || Date.now()).toISOString(),
  };
}
