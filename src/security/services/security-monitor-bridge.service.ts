import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  QueryAccessLogsDto,
  QueryBridgeSummaryDto,
} from '../dto/security-query.dto';
import {
  buildAccessLogsOrder,
  buildAccessLogsWhere,
  hasCursor,
  mapAccessLogRow,
} from '../helpers/access-log-query.helper';
import { isPrivateOrLocalIp } from '../helpers/client-ip.helper';

const LOGIN_SUCCESS_SQL = `event_type = 'LOGIN_SUCCESS'`;
const LOGIN_FAILED_SQL = `event_type = 'LOGIN_FAILED'`;
const REJECTED_SQL = `(status_code IN (401, 403) OR event_type IN ('API_REJECTED', 'PERMISSION_DENIED'))`;
const CLIENT_ERROR_SQL = `(status_code >= 400 AND status_code < 500)`;
const SERVER_ERROR_SQL = `(status_code >= 500 OR status_code = 0)`;

const toNum = (value: unknown) => Number(value || 0);
const toIso = (value: unknown) =>
  new Date((value as string) || Date.now()).toISOString();

/**
 * Puente de telemetría para HelpCopies Monitor (`/api/security/access-logs`,
 * `/ip-summary` y `/country-summary`), con el mismo contrato que ERP y HelpScan.
 */
@Injectable()
export class SecurityMonitorBridgeService {
  private readonly logger = new Logger(SecurityMonitorBridgeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getAccessLogs(query: QueryAccessLogsDto) {
    const page = Math.max(0, Number(query.page ?? 0) || 0);
    const pageSize = Math.min(
      200,
      Math.max(1, Number(query.pageSize ?? 25) || 25),
    );
    const where = buildAccessLogsWhere(query);

    const [rows, total, summary] = await Promise.all([
      this.prisma.securityAccessLog.findMany({
        where,
        orderBy: buildAccessLogsOrder(query),
        take: pageSize,
        skip: hasCursor(query) ? 0 : page * pageSize,
      }),
      this.prisma.securityAccessLog.count({ where }),
      query.skipSummary ? Promise.resolve(undefined) : this.getSummary24h(),
    ]);

    return { data: rows.map(mapAccessLogRow), total, summary };
  }

  async getIpSummary(query: QueryBridgeSummaryDto) {
    const whereSql =
      query.onlyPublic === 'true' ? 'WHERE is_private_ip = false' : '';
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT
        ip_address AS "ipAddress",
        BOOL_OR(is_private_ip) AS "isPrivateIp",
        MAX(country_code) AS "countryCode",
        MAX(country_name) AS "countryName",
        MAX(region) AS "region",
        MAX(city) AS "city",
        MAX(isp_org) AS "ispOrg",
        COUNT(*)::int AS "totalEvents",
        COUNT(*) FILTER (WHERE ${LOGIN_SUCCESS_SQL})::int AS "loginSuccessCount",
        COUNT(*) FILTER (WHERE ${LOGIN_FAILED_SQL})::int AS "loginFailedCount",
        COUNT(*) FILTER (WHERE ${REJECTED_SQL})::int AS "apiRejectedCount",
        COUNT(*) FILTER (WHERE ${CLIENT_ERROR_SQL})::int AS "clientErrorCount",
        COUNT(*) FILTER (WHERE ${SERVER_ERROR_SQL})::int AS "serverErrorCount",
        MAX(created_at) AS "lastSeenAt",
        NULLIF(STRING_AGG(DISTINCT username_attempted, ', '), '') AS "usernamesAttempted",
        (ARRAY_AGG(user_agent ORDER BY created_at DESC) FILTER (WHERE user_agent IS NOT NULL))[1] AS "lastUserAgent"
      FROM security_access_logs
      ${whereSql}
      GROUP BY ip_address
      ORDER BY MAX(created_at) DESC
      LIMIT 500`,
    );

    return {
      data: rows.map((row) => ({
        ipAddress: row.ipAddress,
        isPrivateIp: Boolean(row.isPrivateIp),
        countryCode: row.countryCode ?? null,
        countryName: row.countryName ?? null,
        region: row.region ?? null,
        city: row.city ?? null,
        ispOrg: row.ispOrg ?? null,
        totalEvents: toNum(row.totalEvents),
        loginSuccessCount: toNum(row.loginSuccessCount),
        loginFailedCount: toNum(row.loginFailedCount),
        apiRejectedCount: toNum(row.apiRejectedCount),
        clientErrorCount: toNum(row.clientErrorCount),
        serverErrorCount: toNum(row.serverErrorCount),
        frontendVisitCount: 0,
        lastSeenAt: toIso(row.lastSeenAt),
        usernamesAttempted: row.usernamesAttempted ?? null,
        lastUserAgent: row.lastUserAgent ?? null,
      })),
    };
  }

  async getCountrySummary(query: QueryBridgeSummaryDto) {
    const whereSql =
      query.onlyPublic === 'true' ? 'WHERE is_private_ip = false' : '';
    const countryExpr = `COALESCE(country_code, CASE WHEN is_private_ip THEN 'LOCAL' ELSE 'UNKNOWN' END)`;
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT
        ${countryExpr} AS "countryCode",
        MAX(country_name) AS "countryName",
        BOOL_AND(is_private_ip) AS "isPrivateIp",
        COUNT(DISTINCT ip_address)::int AS "uniqueIps",
        COUNT(*)::int AS "totalEvents",
        COUNT(*) FILTER (WHERE ${LOGIN_SUCCESS_SQL})::int AS "loginSuccessCount",
        COUNT(*) FILTER (WHERE ${LOGIN_FAILED_SQL})::int AS "loginFailedCount",
        COUNT(*) FILTER (WHERE ${REJECTED_SQL})::int AS "apiRejectedCount",
        COUNT(*) FILTER (WHERE ${CLIENT_ERROR_SQL})::int AS "clientErrorCount",
        COUNT(*) FILTER (WHERE ${SERVER_ERROR_SQL})::int AS "serverErrorCount",
        MAX(created_at) AS "lastSeenAt",
        NULLIF(ARRAY_TO_STRING((ARRAY_AGG(DISTINCT ip_address))[1:5], ', '), '') AS "sampleIps"
      FROM security_access_logs
      ${whereSql}
      GROUP BY ${countryExpr}
      ORDER BY COUNT(*) DESC, MAX(created_at) DESC
      LIMIT 250`,
    );

    return {
      data: rows.map((row) => ({
        countryCode:
          row.countryCode === 'UNKNOWN' ? null : (row.countryCode ?? null),
        countryName: row.countryName ?? null,
        isPrivateIp: Boolean(row.isPrivateIp),
        uniqueIps: toNum(row.uniqueIps),
        totalEvents: toNum(row.totalEvents),
        loginSuccessCount: toNum(row.loginSuccessCount),
        loginFailedCount: toNum(row.loginFailedCount),
        apiRejectedCount: toNum(row.apiRejectedCount),
        clientErrorCount: toNum(row.clientErrorCount),
        serverErrorCount: toNum(row.serverErrorCount),
        frontendVisitCount: 0,
        lastSeenAt: toIso(row.lastSeenAt),
        sampleIps: row.sampleIps ?? null,
      })),
    };
  }

  private async getSummary24h() {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = { createdAt: { gte: since } };
    const model = this.prisma.securityAccessLog;

    const [
      ips,
      countries,
      failedLogins24h,
      apiRejected24h,
      errors4xx24h,
      errors5xx24h,
      db,
    ] = await Promise.all([
      model.groupBy({
        by: ['ipAddress'],
        where: { ...recent, isPrivateIp: false },
      }),
      model.groupBy({
        by: ['countryCode'],
        where: { ...recent, isPrivateIp: false, countryCode: { not: null } },
      }),
      model.count({ where: { ...recent, eventType: 'LOGIN_FAILED' } }),
      model.count({
        where: {
          ...recent,
          OR: [
            { statusCode: { in: [401, 403] } },
            { eventType: { in: ['API_REJECTED', 'PERMISSION_DENIED'] } },
          ],
        },
      }),
      model.count({ where: { ...recent, statusCode: { gte: 400, lt: 500 } } }),
      model.count({
        where: {
          ...recent,
          OR: [{ statusCode: { gte: 500 } }, { statusCode: 0 }],
        },
      }),
      this.getDbConnectionStats(),
    ]);

    return {
      uniquePublicIps24h: ips.length,
      uniqueCountries24h: countries.filter((c) => c.countryCode !== 'LOCAL')
        .length,
      failedLogins24h,
      frontendVisits24h: 0,
      apiRejected24h,
      errors4xx24h,
      errors5xx24h,
      ...db,
    };
  }

  /** Conexiones a PostgreSQL; las de IP pública indican la base expuesta a internet. */
  private async getDbConnectionStats() {
    try {
      const rows = await this.prisma.$queryRawUnsafe<
        Array<{ client_addr: string | null }>
      >(
        `SELECT host(client_addr) AS client_addr FROM pg_stat_activity WHERE datname = current_database()`,
      );
      const publicDbConnections = rows.filter(
        (r) => r.client_addr && !isPrivateOrLocalIp(r.client_addr),
      ).length;
      return { activeDbConnections: rows.length, publicDbConnections };
    } catch (err: any) {
      this.logger.debug(
        `No se pudieron leer conexiones de la DB: ${err?.message}`,
      );
      return { activeDbConnections: 0, publicDbConnections: 0 };
    }
  }
}
