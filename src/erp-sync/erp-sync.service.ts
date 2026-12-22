import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { EquipmentStatus, Prisma } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsGateway } from '../notifications/events.gateway';
import { UpdateErpConfigDto } from './dto/update-erp-config.dto';
import { ErpMachineSnapshotService } from './services/erp-machine-snapshot.service';
import {
  DAILY_SYNC_CHECK_INTERVAL_MS,
  isDailySyncDue,
} from './daily-sync.policy';
import {
  joinErpUrl,
  mapErpCustomer,
  mapErpProblem,
  normalizeClientCodeKey,
  unwrapErpCollection,
} from './erp-mapper.helper';
import { mapErpMachineToEquipment } from './erp-machine-snapshot.mapper';
import {
  ERP_API_KEY_HEADER,
  ERP_SYNC_ENDPOINTS,
  readErpConnection,
} from './erp-connection.config';

@Injectable()
export class ErpSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ErpSyncService.name);
  private dailySchedulerTimer: NodeJS.Timeout | null = null;
  private startupCheckTimer: NodeJS.Timeout | null = null;
  private readonly runningTenants = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly httpService: HttpService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly eventsGateway: EventsGateway,
    private readonly snapshotService: ErpMachineSnapshotService,
  ) {}

  onModuleInit() {
    void this.clearStoredCredentials();

    // Sincronización diaria: la primera revisión después de las 00:00 (hora argentina) descarga todo
    // del ERP. Fuera de esa corrida (y de la sincronización o prueba manual) no se consulta al ERP.
    this.startupCheckTimer = setTimeout(() => {
      void this.runDailyAutoSyncIfDue();
    }, 60 * 1000);

    this.dailySchedulerTimer = setInterval(() => {
      void this.runDailyAutoSyncIfDue();
    }, DAILY_SYNC_CHECK_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.startupCheckTimer) {
      clearTimeout(this.startupCheckTimer);
    }
    if (this.dailySchedulerTimer) {
      clearInterval(this.dailySchedulerTimer);
    }
  }

  private async runDailyAutoSyncIfDue() {
    // Sin ERP_BASE_URL / ERP_SYNC_API_KEY no hay conexión: el modal muestra qué variable falta
    if (readErpConnection().missing.length > 0) return;

    try {
      const now = new Date();

      const integrations = await this.prisma.erpIntegration.findMany({
        // `autoSyncMonthly` conserva su nombre en la base: hoy indica la sincronización automática diaria
        where: { isActive: true, autoSyncMonthly: true },
      });

      for (const integration of integrations) {
        if (
          !isDailySyncDue(integration.lastSyncAt, now) ||
          this.runningTenants.has(integration.tenantId)
        ) {
          continue;
        }
        this.logger.log(
          `[ERP Diario] Ejecutando sincronización diaria para tenant ${integration.tenantId}`,
        );
        await this.syncTenantFromErp(integration.tenantId).catch(
          (err: unknown) => {
            this.logger.error(
              `[ERP Diario] Falló tenant ${integration.tenantId}: ${err instanceof Error ? err.message : String(err)}`,
            );
          },
        );
      }
    } catch (error: any) {
      this.logger.error(
        `[ERP Diario] Error al verificar la sincronización diaria: ${this.extractErpErrorMessage(error)}`,
      );
    }
  }

  /**
   * La conexión (URL y clave) vive en variables de entorno y antes se cargaba en el modal: borra de
   * la base las credenciales viejas (usuario, contraseña y clave) para que no queden guardadas.
   */
  private async clearStoredCredentials() {
    try {
      const { count } = await this.prisma.erpIntegration.updateMany({
        where: {
          OR: [
            { password: { not: null } },
            { username: { not: null } },
            { apiKey: { not: null } },
          ],
        },
        data: { password: null, username: null, apiKey: null },
      });
      if (count > 0) {
        this.logger.log(
          `[HelpCopies ERP] Se borraron credenciales guardadas en ${count} integraciones (ahora se usan variables de entorno).`,
        );
      }
    } catch (error: unknown) {
      this.logger.warn(
        `[HelpCopies ERP] No se pudieron borrar credenciales guardadas: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async getConfig(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new NotFoundException('Empresa no encontrada');

    const [
      integration,
      customersCount,
      equipmentsCount,
      problemsCount,
      snapshotsCount,
    ] = await Promise.all([
      this.prisma.erpIntegration.findUnique({ where: { tenantId } }),
      this.prisma.customer.count({ where: { tenantId } }),
      this.prisma.equipment.count({ where: { tenantId } }),
      this.prisma.problemType.count({ where: { tenantId, isActive: true } }),
      this.prisma.erpMachineSnapshot.count({ where: { tenantId } }),
    ]);
    const connection = readErpConnection();

    return {
      config: {
        isActive: integration?.isActive ?? false,
        autoSyncMonthly: integration?.autoSyncMonthly ?? true,
        lastSyncAt: integration?.lastSyncAt ?? null,
        lastSyncStatus: integration?.lastSyncStatus ?? null,
        lastSyncSummary: integration?.lastSyncSummary ?? null,
      },
      // Nunca se devuelve la clave: solo si está cargada
      connection: {
        baseUrl: connection.baseUrl,
        hasApiKey: Boolean(connection.apiKey),
        missing: connection.missing,
      },
      stats: {
        customersCount,
        equipmentsCount,
        problemsCount,
        snapshotsCount,
      },
    };
  }

  /** Solo se configura si la integración está activa y si corre la sincronización diaria. */
  async updateConfig(
    tenantId: string,
    dto: UpdateErpConfigDto,
    actorUserId: string,
  ) {
    const data = {
      ...(dto.autoSyncMonthly !== undefined
        ? { autoSyncMonthly: dto.autoSyncMonthly }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };
    const saved = await this.prisma.erpIntegration.upsert({
      where: { tenantId },
      update: data,
      create: { tenantId, ...data },
    });

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'ERP_CONFIG_UPDATED',
      entity: 'ErpIntegration',
      entityId: saved.id,
      payload: {
        autoSyncMonthly: saved.autoSyncMonthly,
        isActive: saved.isActive,
      },
    });

    this.logger.log(
      `[HelpCopies ERP] Configuración guardada para tenant ${tenantId} (Activa: ${saved.isActive}, diaria: ${saved.autoSyncMonthly})`,
    );

    return this.getConfig(tenantId);
  }

  private extractErpErrorMessage(error: any): string {
    const status = error?.response?.status;
    const rawMsg = error?.response?.data?.message;
    const msg =
      (Array.isArray(rawMsg) ? rawMsg.join(', ') : rawMsg) ||
      error?.message ||
      'Error de conexión';
    return status ? `HTTP ${status}: ${msg}` : msg;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private reportSyncProgress(params: {
    tenantId?: string;
    stage:
      | 'auth'
      | 'fetch_customers'
      | 'fetch_equipments'
      | 'fetch_problems'
      | 'save_customers'
      | 'save_equipments'
      | 'save_problems'
      | 'save_snapshots'
      | 'completed'
      | 'error';
    level?: 'info' | 'success' | 'warn' | 'error';
    message: string;
    progress?: number;
  }) {
    const level = params.level || 'info';
    const logLine = `[HelpCopies ERP] ${params.message}`;
    if (level === 'error') {
      this.logger.error(logLine);
    } else if (level === 'warn') {
      this.logger.warn(logLine);
    } else {
      this.logger.log(logLine);
    }

    if (params.tenantId) {
      this.eventsGateway.emitToTenantAndSuperAdmins(
        params.tenantId,
        'erp:sync_progress',
        {
          tenantId: params.tenantId,
          stage: params.stage,
          level,
          message: params.message,
          progress: params.progress,
          timestamp: new Date().toISOString(),
        },
      );
    }
  }

  /**
   * Ejecuta una petición HTTP hacia HelpCopies ERP reintentando ante HTTP 429 (ThrottlerException).
   */
  private async requestWithRateLimitRetry<T>(
    label: string,
    fn: () => Promise<T>,
    maxRetries = 4,
    onRetryWarn?: (message: string) => void,
  ): Promise<T> {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error: any) {
        const status = error?.response?.status;
        if (status !== 429 || attempt === maxRetries) {
          throw error;
        }
        const retryAfterRaw =
          error?.response?.headers?.['retry-after'] ||
          error?.response?.headers?.['x-ratelimit-reset'];
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const defaultDelays = [3000, 6000, 10000, 15000];
        const waitMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 30000)
            : (defaultDelays[attempt] ?? 15000);
        const warnMsg = `Límite de peticiones (HTTP 429) en ${label}. Esperando ${Math.round(waitMs / 1000)}s para reintentar (${attempt + 1}/${maxRetries})...`;
        if (onRetryWarn) {
          onRetryWarn(warnMsg);
        } else {
          this.logger.warn(`[HelpCopies ERP] ${warnMsg}`);
        }
        await this.sleep(waitMs);
      }
    }
    throw new BadRequestException(`Se agotaron los reintentos para ${label}`);
  }

  async getProblems(tenantId: string) {
    return this.prisma.problemType.findMany({
      where: { tenantId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  /** URL y headers del ERP a partir de las variables de entorno; falla con un mensaje claro si falta alguna. */
  private buildConnection(): {
    baseUrl: string;
    headers: Record<string, string>;
  } {
    const connection = readErpConnection();
    if (!connection.baseUrl || !connection.apiKey) {
      throw new BadRequestException(
        `Falta configurar ${connection.missing.join(' y ')} en las variables de entorno del servidor de WhatsApp IA`,
      );
    }
    return {
      baseUrl: connection.baseUrl,
      headers: {
        Accept: 'application/json',
        [ERP_API_KEY_HEADER]: connection.apiKey,
      },
    };
  }

  private async probeEndpoint(
    label: string,
    baseUrl: string,
    endpoint: string,
    headers: Record<string, string>,
  ) {
    const url = joinErpUrl(baseUrl, endpoint);
    try {
      const response = await this.requestWithRateLimitRetry(label, () =>
        firstValueFrom(this.httpService.get(url, { headers })),
      );
      const unwrapped = unwrapErpCollection(response.data);
      const detected = unwrapped.total ?? unwrapped.items.length;
      this.logger.log(
        `[HelpCopies ERP] ✔ ${label} conectado correctamente (${url}) -> ${detected} registros`,
      );
      return { ok: true as const, detected, items: unwrapped.items, url };
    } catch (error: any) {
      const detail = this.extractErpErrorMessage(error);
      this.logger.error(
        `[HelpCopies ERP] ✖ Falló conexión a ${label} (${url}): ${detail}`,
      );
      return { ok: false as const, detail, url };
    }
  }

  private async fetchCollection(
    label: string,
    baseUrl: string,
    endpoint: string,
    headers: Record<string, string>,
    paginateIfWrapped = false,
    progressMeta?: {
      tenantId: string;
      stage: 'fetch_customers' | 'fetch_equipments' | 'fetch_problems';
      startProgress: number;
      endProgress: number;
    },
  ): Promise<Record<string, any>[]> {
    const firstUrl = joinErpUrl(baseUrl, endpoint);
    const emit = (
      message: string,
      level: 'info' | 'success' | 'warn' | 'error' = 'info',
      progress?: number,
    ) => {
      if (progressMeta) {
        this.reportSyncProgress({
          tenantId: progressMeta.tenantId,
          stage: progressMeta.stage,
          level,
          message,
          progress,
        });
      } else if (level === 'error') {
        this.logger.error(`[HelpCopies ERP] ${message}`);
      } else if (level === 'warn') {
        this.logger.warn(`[HelpCopies ERP] ${message}`);
      } else {
        this.logger.log(`[HelpCopies ERP] ${message}`);
      }
    };

    try {
      emit(
        `Descargando ${label} desde ${firstUrl}...`,
        'info',
        progressMeta?.startProgress,
      );
      const firstRes = await this.requestWithRateLimitRetry(
        `${label} (pág. 1)`,
        () => firstValueFrom(this.httpService.get(firstUrl, { headers })),
        4,
        (warnMsg) => emit(warnMsg, 'warn', progressMeta?.startProgress),
      );
      const firstUnwrapped = unwrapErpCollection(firstRes.data);

      if (
        !paginateIfWrapped ||
        firstUnwrapped.total === null ||
        firstUnwrapped.items.length >= firstUnwrapped.total ||
        firstUnwrapped.items.length === 0
      ) {
        emit(
          `✔ ${label} descargados (${firstUnwrapped.items.length} registros).`,
          'success',
          progressMeta?.endProgress,
        );
        return firstUnwrapped.items;
      }

      // Si /clients viene paginado ({ data, total }), recorremos las páginas siguientes con pausa anti-throttling
      const collected = [...firstUnwrapped.items];
      const pageSize = firstUnwrapped.items.length;
      const totalPages = Math.min(
        Math.ceil(firstUnwrapped.total / pageSize),
        100,
      );
      const separator = firstUrl.includes('?') ? '&' : '?';

      emit(
        `${label}: página 1/${totalPages} (${collected.length}/${firstUnwrapped.total} registros)...`,
        'info',
        progressMeta
          ? Math.round(
              progressMeta.startProgress +
                ((progressMeta.endProgress - progressMeta.startProgress) * 1) /
                  totalPages,
            )
          : undefined,
      );

      for (let page = 2; page <= totalPages; page++) {
        await this.sleep(350);
        const pageUrl = `${firstUrl}${separator}page=${page}&limit=${pageSize}`;
        const pageProgress = progressMeta
          ? Math.round(
              progressMeta.startProgress +
                ((progressMeta.endProgress - progressMeta.startProgress) *
                  page) /
                  totalPages,
            )
          : undefined;
        const pageRes = await this.requestWithRateLimitRetry(
          `${label} (pág. ${page}/${totalPages})`,
          () => firstValueFrom(this.httpService.get(pageUrl, { headers })),
          4,
          (warnMsg) => emit(warnMsg, 'warn', pageProgress),
        );
        const next = unwrapErpCollection(pageRes.data);
        if (next.items.length === 0) break;
        collected.push(...next.items);
        emit(
          `${label}: página ${page}/${totalPages} (${collected.length}/${firstUnwrapped.total} registros)...`,
          'info',
          pageProgress,
        );
        if (collected.length >= firstUnwrapped.total) break;
      }

      emit(
        `✔ ${label} descargados (${collected.length} registros).`,
        'success',
        progressMeta?.endProgress,
      );
      return collected;
    } catch (error: any) {
      const detail = this.extractErpErrorMessage(error);
      emit(
        `✖ No se pudieron obtener ${label} (${firstUrl}): ${detail}`,
        'error',
      );
      throw error;
    }
  }

  private async upsertCustomerRow(
    tenantId: string,
    rawRow: Record<string, any>,
    index: number,
    customerIdByCode: Map<string, string>,
  ): Promise<'created' | 'updated' | 'skipped'> {
    const mapped = mapErpCustomer(rawRow, index);
    if (!mapped) return 'skipped';

    const codeKey = normalizeClientCodeKey(mapped.externalCode);

    let existing = await this.prisma.customer.findFirst({
      where: {
        tenantId,
        OR: [{ externalCode: mapped.externalCode }, { externalCode: codeKey }],
      },
    });
    if (!existing) {
      existing = await this.prisma.customer.findUnique({
        where: { tenantId_phone: { tenantId, phone: mapped.phone } },
      });
    }

    if (existing) {
      const updated = await this.prisma.customer.update({
        where: { id: existing.id },
        data: {
          externalCode: mapped.externalCode,
          name: mapped.name,
          companyName: mapped.companyName,
          email: mapped.email ?? existing.email,
          cuit: mapped.cuit ?? existing.cuit,
          address: mapped.address ?? existing.address,
          locality: mapped.locality ?? existing.locality,
          notes: mapped.notes ?? existing.notes,
          isActive: true,
        },
      });
      customerIdByCode.set(mapped.externalCode, updated.id);
      customerIdByCode.set(codeKey, updated.id);
      return 'updated';
    }

    const phoneCollision = await this.prisma.customer.findUnique({
      where: { tenantId_phone: { tenantId, phone: mapped.phone } },
    });
    const safePhone = phoneCollision
      ? `${mapped.phone}-${mapped.externalCode}`
      : mapped.phone;

    const created = await this.prisma.customer.create({
      data: {
        tenantId,
        externalCode: mapped.externalCode,
        name: mapped.name,
        companyName: mapped.companyName,
        phone: safePhone,
        email: mapped.email,
        cuit: mapped.cuit,
        address: mapped.address,
        locality: mapped.locality,
        notes: mapped.notes,
      },
    });
    customerIdByCode.set(mapped.externalCode, created.id);
    customerIdByCode.set(codeKey, created.id);
    return 'created';
  }

  /**
   * Guarda el tipo de contrato y la cobertura de cada equipo en `ErpMachineSnapshot`, con las mismas
   * filas ya descargadas para los equipos. Si falla, la sincronización sigue y queda como PARTIAL.
   */
  /**
   * Da de baja clientes, equipos y problemas del ERP que ya no llegan (inactivos o borrados allá).
   * No se borran: tienen tickets y conversaciones. Una lista vacía no da de baja nada, porque
   * indica una falla del ERP y no que todo esté inactivo. Lo creado en WhatsApp IA no se toca.
   */
  private async deactivateMissing(
    tenantId: string,
    received: {
      customersRaw: Record<string, any>[];
      equipmentsRaw: Record<string, unknown>[];
      problemsRaw: Record<string, any>[];
      customerIdByCode: Map<string, string>;
    },
    summary: {
      customersDeactivated: number;
      equipmentsDeactivated: number;
      problemsDeactivated: number;
      errors: string[];
    },
  ) {
    try {
      if (received.customersRaw.length > 0) {
        const activeIds = Array.from(
          new Set(received.customerIdByCode.values()),
        );
        const { count } = await this.prisma.customer.updateMany({
          where: {
            tenantId,
            externalCode: { not: null },
            isActive: true,
            id: { notIn: activeIds },
          },
          data: { isActive: false },
        });
        summary.customersDeactivated = count;
      }

      if (received.equipmentsRaw.length > 0) {
        const activeCodes = received.equipmentsRaw
          .map((row) => mapErpMachineToEquipment(row)?.externalCode)
          .filter((code): code is string => Boolean(code));
        const { count } = await this.prisma.equipment.updateMany({
          where: {
            tenantId,
            externalCode: { not: null, notIn: activeCodes },
            status: { not: EquipmentStatus.DECOMMISSIONED },
          },
          data: { status: EquipmentStatus.DECOMMISSIONED },
        });
        summary.equipmentsDeactivated = count;
      }

      if (received.problemsRaw.length > 0) {
        const activeCodes = received.problemsRaw
          .map((row) => mapErpProblem(row)?.externalCode)
          .filter((code): code is string => Boolean(code));
        const { count } = await this.prisma.problemType.updateMany({
          where: {
            tenantId,
            externalCode: { not: null, notIn: activeCodes },
            isActive: true,
          },
          data: { isActive: false },
        });
        summary.problemsDeactivated = count;
      }

      this.reportSyncProgress({
        tenantId,
        stage: 'save_snapshots',
        level: 'success',
        message: `✔ Dados de baja por estar inactivos en el ERP: ${summary.customersDeactivated} clientes, ${summary.equipmentsDeactivated} equipos y ${summary.problemsDeactivated} problemas.`,
        progress: 99,
      });
    } catch (error: unknown) {
      const detail = this.extractErpErrorMessage(error);
      summary.errors.push(`Baja de inactivos: ${detail}`);
    }
  }

  private async saveMachineSnapshots(
    tenantId: string,
    rows: Record<string, unknown>[],
    summary: {
      snapshotsSaved: number;
      snapshotsRemoved: number;
      errors: string[];
    },
  ) {
    try {
      const result = await this.snapshotService.saveSnapshots(tenantId, rows, {
        replaceMissing: true,
      });
      summary.snapshotsSaved = result.saved;
      summary.snapshotsRemoved = result.removed;
      this.reportSyncProgress({
        tenantId,
        stage: 'save_snapshots',
        level: 'success',
        message: `✔ Contratos y cobertura guardados: ${result.saved} equipos (${result.removed} dados de baja).`,
        progress: 99,
      });
    } catch (error: any) {
      const detail = this.extractErpErrorMessage(error);
      summary.errors.push(`Contratos y cobertura: ${detail}`);
      this.reportSyncProgress({
        tenantId,
        stage: 'save_snapshots',
        level: 'warn',
        message: `⚠ No se pudieron guardar contratos y cobertura: ${detail}`,
        progress: 99,
      });
    }
  }

  async testConnection(tenantId: string) {
    const { baseUrl, headers } = this.buildConnection();
    this.logger.log(
      `[HelpCopies ERP] Probando conexión con ${baseUrl} (tenant ${tenantId})...`,
    );

    try {
      const customersProbe = await this.probeEndpoint(
        'Clientes',
        baseUrl,
        ERP_SYNC_ENDPOINTS.customers,
        headers,
      );
      await this.sleep(250);
      const equipmentsProbe = await this.probeEndpoint(
        'Equipos',
        baseUrl,
        ERP_SYNC_ENDPOINTS.equipments,
        headers,
      );
      await this.sleep(250);
      const problemsProbe = await this.probeEndpoint(
        'Problemas',
        baseUrl,
        ERP_SYNC_ENDPOINTS.problems,
        headers,
      );

      const failed = [
        !customersProbe.ok ? `Clientes (${customersProbe.detail})` : null,
        !equipmentsProbe.ok ? `Equipos (${equipmentsProbe.detail})` : null,
        !problemsProbe.ok ? `Problemas (${problemsProbe.detail})` : null,
      ].filter(Boolean);

      if (
        failed.length > 0 ||
        !customersProbe.ok ||
        !equipmentsProbe.ok ||
        !problemsProbe.ok
      ) {
        throw new BadRequestException(
          `No se pudo conectar con HelpCopies ERP: ${failed.join(' | ')}`,
        );
      }

      this.logger.log(
        `[HelpCopies ERP] ✔ Conexión exitosa para tenant ${tenantId} | Clientes: ${customersProbe.detected} | Equipos: ${equipmentsProbe.detected} | Problemas: ${problemsProbe.detected}`,
      );

      const detectedContractTypes = Array.from(
        new Set(
          equipmentsProbe.items
            .map((row) => mapErpMachineToEquipment(row)?.specifications)
            .filter(Boolean)
            .map((spec) => {
              const label = spec!.machineType || 'Sin tipo';
              const tonerTag =
                spec!.includeToner === true
                  ? 'incluye tóner'
                  : spec!.includeToner === false
                    ? 'sin tóner'
                    : 'tóner N/D';
              return `${label} (${tonerTag})`;
            }),
        ),
      ).slice(0, 12);

      return {
        connected: true,
        customersDetected: customersProbe.detected,
        equipmentsDetected: equipmentsProbe.detected,
        problemsDetected: problemsProbe.detected,
        detectedContractTypes,
        sampleKeys: {
          customer: customersProbe.items[0]
            ? Object.keys(customersProbe.items[0]).slice(0, 8)
            : [],
          equipment: equipmentsProbe.items[0]
            ? Object.keys(equipmentsProbe.items[0]).slice(0, 8)
            : [],
          problem: problemsProbe.items[0]
            ? Object.keys(problemsProbe.items[0]).slice(0, 8)
            : [],
        },
      };
    } catch (error: any) {
      if (error instanceof BadRequestException) throw error;
      const detail = this.extractErpErrorMessage(error);
      this.logger.error(
        `[HelpCopies ERP] ✖ No se pudo conectar con HelpCopies ERP (${baseUrl}): ${detail}`,
      );
      throw new BadRequestException(
        `No se pudo conectar con HelpCopies ERP: ${detail}`,
      );
    }
  }

  async syncTenantFromErp(tenantId: string, actorUserId?: string) {
    if (this.runningTenants.has(tenantId)) {
      throw new BadRequestException(
        'Ya hay una sincronización ERP en curso para esta empresa',
      );
    }

    const { baseUrl, headers } = this.buildConnection();
    const integration = await this.prisma.erpIntegration.upsert({
      where: { tenantId },
      update: {},
      create: { tenantId },
    });

    this.runningTenants.add(tenantId);
    this.reportSyncProgress({
      tenantId,
      stage: 'auth',
      message: `Iniciando sincronización ERP desde ${baseUrl}...`,
      progress: 2,
    });

    const summary = {
      customersCreated: 0,
      customersUpdated: 0,
      equipmentsCreated: 0,
      equipmentsUpdated: 0,
      equipmentsOrphan: 0,
      problemsCreated: 0,
      problemsUpdated: 0,
      customersDeactivated: 0,
      equipmentsDeactivated: 0,
      problemsDeactivated: 0,
      snapshotsSaved: 0,
      snapshotsRemoved: 0,
      errors: [] as string[],
    };

    try {
      const customersRaw = await this.fetchCollection(
        'Clientes',
        baseUrl,
        ERP_SYNC_ENDPOINTS.customers,
        headers,
        true,
        {
          tenantId,
          stage: 'fetch_customers',
          startProgress: 12,
          endProgress: 35,
        },
      );
      await this.sleep(350);
      // Una sola descarga de equipos: alimenta la tabla de equipos y la de contratos y cobertura
      const equipmentsRaw = await this.fetchCollection(
        'Equipos',
        baseUrl,
        ERP_SYNC_ENDPOINTS.equipments,
        headers,
        true,
        {
          tenantId,
          stage: 'fetch_equipments',
          startProgress: 36,
          endProgress: 48,
        },
      );
      await this.sleep(350);
      const problemsRaw = await this.fetchCollection(
        'Problemas',
        baseUrl,
        ERP_SYNC_ENDPOINTS.problems,
        headers,
        false,
        {
          tenantId,
          stage: 'fetch_problems',
          startProgress: 49,
          endProgress: 56,
        },
      );

      const customerIdByCode = new Map<string, string>();

      // 1. Clientes (/integrations/whatsapp/clients -> { data, total })
      this.reportSyncProgress({
        tenantId,
        stage: 'save_customers',
        message: `Guardando ${customersRaw.length} clientes en base de datos...`,
        progress: 58,
      });
      for (let i = 0; i < customersRaw.length; i++) {
        const res = await this.upsertCustomerRow(
          tenantId,
          customersRaw[i],
          i,
          customerIdByCode,
        );
        if (res === 'created') summary.customersCreated++;
        else if (res === 'updated') summary.customersUpdated++;

        if ((i + 1) % 25 === 0 && i + 1 < customersRaw.length) {
          const pct = Math.round(58 + ((i + 1) / customersRaw.length) * 16);
          this.reportSyncProgress({
            tenantId,
            stage: 'save_customers',
            message: `Procesando clientes: ${i + 1}/${customersRaw.length}...`,
            progress: pct,
          });
        }
      }
      this.reportSyncProgress({
        tenantId,
        stage: 'save_customers',
        level: 'success',
        message: `✔ Clientes guardados: +${summary.customersCreated} nuevos, ${summary.customersUpdated} actualizados.`,
        progress: 75,
      });

      // 2. Equipos (/integrations/whatsapp/machines, con cliente, tipo de contrato y cobertura)
      this.reportSyncProgress({
        tenantId,
        stage: 'save_equipments',
        message: `Guardando ${equipmentsRaw.length} equipos en base de datos...`,
        progress: 76,
      });
      for (let i = 0; i < equipmentsRaw.length; i++) {
        const mapped = mapErpMachineToEquipment(equipmentsRaw[i]);
        if (!mapped) continue;

        const codeKey = normalizeClientCodeKey(mapped.clientCode);
        let customerId =
          customerIdByCode.get(mapped.clientCode) ||
          customerIdByCode.get(codeKey);

        if (!customerId) {
          const fallbackCustomer = await this.prisma.customer.findFirst({
            where: {
              tenantId,
              OR: [
                { externalCode: mapped.clientCode },
                { externalCode: codeKey },
              ],
            },
            select: { id: true },
          });
          customerId = fallbackCustomer?.id;
        }

        // Si la máquina trae el objeto `client` enriquecido desde Tango y no estaba guardado aún, lo sincronizamos
        if (!customerId && mapped.embeddedClient) {
          const res = await this.upsertCustomerRow(
            tenantId,
            mapped.embeddedClient,
            i,
            customerIdByCode,
          );
          if (res === 'created') summary.customersCreated++;
          else if (res === 'updated') summary.customersUpdated++;
          customerId =
            customerIdByCode.get(mapped.clientCode) ||
            customerIdByCode.get(codeKey);
        }

        if (!customerId) {
          summary.equipmentsOrphan++;
          continue;
        }

        const existingEq = await this.prisma.equipment.findFirst({
          where: {
            tenantId,
            OR: [
              { externalCode: mapped.externalCode },
              ...(mapped.serialNumber
                ? [{ serialNumber: mapped.serialNumber }]
                : []),
            ],
          },
        });

        if (existingEq) {
          await this.prisma.equipment.update({
            where: { id: existingEq.id },
            data: {
              customerId,
              externalCode: mapped.externalCode,
              clientCode: mapped.clientCode,
              name: mapped.name,
              brand: mapped.brand ?? existingEq.brand,
              model: mapped.model ?? existingEq.model,
              serialNumber: mapped.serialNumber ?? existingEq.serialNumber,
              status: mapped.status,
              notes: mapped.notes ?? existingEq.notes,
              specifications: mapped.specifications as Prisma.InputJsonValue,
            },
          });
          summary.equipmentsUpdated++;
        } else {
          await this.prisma.equipment.create({
            data: {
              tenantId,
              customerId,
              externalCode: mapped.externalCode,
              clientCode: mapped.clientCode,
              name: mapped.name,
              brand: mapped.brand,
              model: mapped.model,
              serialNumber: mapped.serialNumber,
              status: mapped.status,
              notes: mapped.notes,
              specifications: mapped.specifications as Prisma.InputJsonValue,
            },
          });
          summary.equipmentsCreated++;
        }

        if ((i + 1) % 25 === 0 && i + 1 < equipmentsRaw.length) {
          const pct = Math.round(76 + ((i + 1) / equipmentsRaw.length) * 14);
          this.reportSyncProgress({
            tenantId,
            stage: 'save_equipments',
            message: `Procesando equipos: ${i + 1}/${equipmentsRaw.length}...`,
            progress: pct,
          });
        }
      }
      this.reportSyncProgress({
        tenantId,
        stage: 'save_equipments',
        level: 'success',
        message: `✔ Equipos guardados: +${summary.equipmentsCreated} nuevos, ${summary.equipmentsUpdated} actualizados (${summary.equipmentsOrphan} sin cliente).`,
        progress: 91,
      });

      // 3. Catálogo de problemas (/integrations/whatsapp/problems)
      this.reportSyncProgress({
        tenantId,
        stage: 'save_problems',
        message: `Guardando ${problemsRaw.length} problemas en el catálogo...`,
        progress: 92,
      });
      for (const row of problemsRaw) {
        const mapped = mapErpProblem(row);
        if (!mapped) continue;

        const existingProblem = await this.prisma.problemType.findFirst({
          where: {
            tenantId,
            OR: [
              ...(mapped.externalCode
                ? [{ externalCode: mapped.externalCode }]
                : []),
              { name: mapped.name },
            ],
          },
        });

        if (existingProblem) {
          await this.prisma.problemType.update({
            where: { id: existingProblem.id },
            data: {
              externalCode: mapped.externalCode ?? existingProblem.externalCode,
              name: mapped.name,
              description: mapped.description ?? existingProblem.description,
              defaultReason: mapped.defaultReason,
              defaultServiceType: mapped.defaultServiceType,
              isActive: mapped.isActive,
            },
          });
          summary.problemsUpdated++;
        } else {
          await this.prisma.problemType.create({
            data: {
              tenantId,
              externalCode: mapped.externalCode,
              name: mapped.name,
              description: mapped.description,
              defaultReason: mapped.defaultReason,
              defaultServiceType: mapped.defaultServiceType,
              isActive: mapped.isActive,
            },
          });
          summary.problemsCreated++;
        }
      }

      // 4. Tipo de contrato y cobertura de cada equipo (mismas filas del paso 2)
      await this.saveMachineSnapshots(tenantId, equipmentsRaw, summary);

      // 5. El ERP envía solo lo activo: lo que dejó de llegar se da de baja
      await this.deactivateMissing(
        tenantId,
        { customersRaw, equipmentsRaw, problemsRaw, customerIdByCode },
        summary,
      );

      await this.prisma.erpIntegration.update({
        where: { tenantId },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus:
            summary.equipmentsOrphan > 0 || summary.errors.length > 0
              ? 'PARTIAL'
              : 'SUCCESS',
          lastSyncSummary: summary as unknown as Prisma.InputJsonValue,
        },
      });

      await this.auditService.log({
        tenantId,
        userId: actorUserId,
        action: 'ERP_SYNC_COMPLETED',
        entity: 'ErpIntegration',
        entityId: integration.id,
        payload: summary,
      });

      await this.notificationsService.notify({
        tenantId,
        type: 'erp.sync_completed',
        title: 'Sincronización HelpCopies ERP completada',
        body: `Clientes: +${summary.customersCreated}/~${summary.customersUpdated} | Equipos: +${summary.equipmentsCreated}/~${summary.equipmentsUpdated} | Problemas: +${summary.problemsCreated}/~${summary.problemsUpdated}`,
        link: '/companies',
      });

      this.reportSyncProgress({
        tenantId,
        stage: 'completed',
        level: 'success',
        message: `✔ Sincronización completada | Clientes: +${summary.customersCreated}/~${summary.customersUpdated} | Equipos: +${summary.equipmentsCreated}/~${summary.equipmentsUpdated} (sin cliente: ${summary.equipmentsOrphan}) | Problemas: +${summary.problemsCreated}/~${summary.problemsUpdated} | Contratos y cobertura: ${summary.snapshotsSaved} equipos`,
        progress: 100,
      });

      return summary;
    } catch (error: any) {
      const detail = this.extractErpErrorMessage(error);
      summary.errors.push(detail);

      this.reportSyncProgress({
        tenantId,
        stage: 'error',
        level: 'error',
        message: `✖ Falló la sincronización ERP: ${detail}`,
      });

      await this.prisma.erpIntegration.update({
        where: { tenantId },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: 'FAILED',
          lastSyncSummary: summary as unknown as Prisma.InputJsonValue,
        },
      });

      throw new BadRequestException(
        `Fallo en la sincronización ERP: ${detail}`,
      );
    } finally {
      this.runningTenants.delete(tenantId);
    }
  }
}
