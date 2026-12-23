import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountingCounterStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { readArgentinaClock } from '../accounting-outreach/argentina-clock';
import { AuditService } from '../audit/audit.service';
import { normalizeArgentinePhone } from '../contacts/argentine-phone.normalizer';
import { ListAccountingClientsDto } from './dto/list-accounting-clients.dto';
import { CreateAccountingClientDto } from './dto/create-accounting-client.dto';
import { UpdateAccountingClientDto } from './dto/update-accounting-client.dto';
import { UpdateAccountingClientStatusDto } from './dto/update-accounting-client-status.dto';
import {
  AccountingClientStage,
  previousMonthKey,
  stageWhere,
} from './accounting-client-stage';

const DEFAULT_PAGE_SIZE = 10;
const AUDIT_ENTITY = 'AccountingClient';

/** Filtro de estado: "activos" son los que reciben envíos (habilitados y sin baja). */
const STATUS_WHERE: Record<
  NonNullable<ListAccountingClientsDto['status']>,
  Prisma.AccountingClientWhereInput
> = {
  active: { isActive: true, optedOutAt: null },
  inactive: { isActive: false },
  opted_out: { optedOutAt: { not: null } },
};

/**
 * Listado de Clientes Contadores: alta, edición, baja y consulta paginada con filtros.
 */
@Injectable()
export class AccountingClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(tenantId: string, query: ListAccountingClientsDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where = this.buildWhere(tenantId, query);

    const monthKey = readArgentinaClock(new Date()).monthKey;
    const previousMonth = previousMonthKey(monthKey);

    const [items, total] = await this.prisma.$transaction([
      this.prisma.accountingClient.findMany({
        where,
        orderBy: { [query.sortBy ?? 'createdAt']: query.sortOrder ?? 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        // Contadores de este mes y del anterior (columna "Contador" y diferencia)
        include: {
          counterReadings: {
            where: { cycleMonth: { in: [monthKey, previousMonth] } },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              value: true,
              source: true,
              status: true,
              reviewReason: true,
              cycleMonth: true,
              createdAt: true,
            },
          },
        },
      }),
      this.prisma.accountingClient.count({ where }),
    ]);

    return {
      items: items.map(({ counterReadings, ...client }) => ({
        ...client,
        counterReadings: counterReadings.filter(
          (r) => r.cycleMonth === monthKey,
        ),
        // Del mes anterior solo cuentan los confirmados
        previousCounterReadings: counterReadings.filter(
          (r) =>
            r.cycleMonth === previousMonth &&
            r.status === AccountingCounterStatus.CONFIRMED,
        ),
      })),
      total,
      page,
      pageSize,
    };
  }

  /** Totales del mes para los filtros rápidos del listado (respetan la búsqueda). */
  async summary(tenantId: string, search?: string) {
    const base = this.buildWhere(tenantId, { search });
    const monthKey = readArgentinaClock(new Date()).monthKey;
    const countStage = (stage: AccountingClientStage) =>
      this.prisma.accountingClient.count({
        where: { AND: [base, stageWhere(stage, monthKey)] },
      });
    const [missing, media, noData, done] = await this.prisma.$transaction([
      countStage('missing'),
      countStage('media'),
      countStage('no_data'),
      countStage('done'),
    ]);
    return { missing, media, noData, done };
  }

  async create(
    tenantId: string,
    dto: CreateAccountingClientDto,
    userId?: string,
  ) {
    const phone = this.requireValidPhone(dto.phone);
    await this.assertPhoneAvailable(tenantId, phone);

    const client = await this.prisma.accountingClient.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        phone,
        notes: dto.notes?.trim() || null,
        cycleMonth: readArgentinaClock(new Date()).monthKey,
      },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_CLIENT_CREATED',
      entity: AUDIT_ENTITY,
      entityId: client.id,
      payload: { name: client.name, phone: client.phone },
    });
    return client;
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateAccountingClientDto,
    userId?: string,
  ) {
    const existing = await this.findOwned(tenantId, id);
    const data: Prisma.AccountingClientUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.notes !== undefined) data.notes = dto.notes.trim() || null;
    if (dto.phone !== undefined) {
      const phone = this.requireValidPhone(dto.phone);
      if (phone !== existing.phone)
        await this.assertPhoneAvailable(tenantId, phone);
      data.phone = phone;
    }

    const client = await this.prisma.accountingClient.update({
      where: { id },
      data,
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_CLIENT_UPDATED',
      entity: AUDIT_ENTITY,
      entityId: id,
      payload: { ...dto },
    });
    return client;
  }

  async setStatus(
    tenantId: string,
    id: string,
    dto: UpdateAccountingClientStatusDto,
    userId?: string,
  ) {
    await this.findOwned(tenantId, id);
    const client = await this.prisma.accountingClient.update({
      where: { id },
      data: { isActive: dto.isActive },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: dto.isActive
        ? 'ACCOUNTING_CLIENT_ENABLED'
        : 'ACCOUNTING_CLIENT_DISABLED',
      entity: AUDIT_ENTITY,
      entityId: id,
    });
    return client;
  }

  /**
   * Vuelve "Respondió" a No para que el cliente reciba de nuevo los mensajes programados del mes:
   * el seguimiento se reinicia desde el mensaje inicial (en el próximo horario de la campaña).
   * Se conserva la fecha de su última respuesta como historial.
   */
  async resetReply(tenantId: string, id: string, userId?: string) {
    await this.findOwned(tenantId, id);
    const client = await this.prisma.accountingClient.update({
      where: { id },
      data: {
        hasReplied: false,
        pendingMediaAt: null,
        unansweredCount: 0,
        lastOutreachLevel: null,
        repliedAtLevel: null,
        replyOrigin: null,
      },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_CLIENT_REPLY_RESET',
      entity: AUDIT_ENTITY,
      entityId: id,
    });
    return client;
  }

  async remove(tenantId: string, id: string, userId?: string) {
    const existing = await this.findOwned(tenantId, id);
    await this.prisma.accountingClient.delete({ where: { id } });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_CLIENT_DELETED',
      entity: AUDIT_ENTITY,
      entityId: id,
      payload: { name: existing.name, phone: existing.phone },
    });
    return { success: true, id };
  }

  private buildWhere(
    tenantId: string,
    query: ListAccountingClientsDto,
  ): Prisma.AccountingClientWhereInput {
    const search = query.search?.trim();
    const searchDigits = search?.replace(/\D/g, '');

    return {
      tenantId,
      ...(query.replied ? { hasReplied: query.replied === 'yes' } : {}),
      // AND: el estado y la etapa filtran campos en común (isActive, optedOutAt) y deben sumarse
      AND: [
        query.status ? STATUS_WHERE[query.status] : {},
        query.stage
          ? stageWhere(query.stage, readArgentinaClock(new Date()).monthKey)
          : {},
      ],
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              ...(searchDigits ? [{ phone: { contains: searchDigits } }] : []),
            ],
          }
        : {}),
    };
  }

  private requireValidPhone(rawPhone: string): string {
    const phone = normalizeArgentinePhone(rawPhone);
    if (!phone) {
      throw new BadRequestException(
        'El teléfono no es un celular argentino válido (ej. 11 1234-5678)',
      );
    }
    return phone;
  }

  private async assertPhoneAvailable(tenantId: string, phone: string) {
    const duplicate = await this.prisma.accountingClient.findUnique({
      where: { tenantId_phone: { tenantId, phone } },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe un cliente con ese teléfono');
    }
  }

  private async findOwned(tenantId: string, id: string) {
    const client = await this.prisma.accountingClient.findFirst({
      where: { id, tenantId },
    });
    if (!client) {
      throw new NotFoundException('Cliente no encontrado');
    }
    return client;
  }
}
