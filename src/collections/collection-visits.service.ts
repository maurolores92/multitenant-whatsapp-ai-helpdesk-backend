import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AgentArea,
  CollectionVisit,
  CollectionVisitStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { toAmount } from './account-statement.mapper';
import { CollectionVisitData } from './collection-visit.policy';
import { UpdateCollectionVisitDto } from './dto/update-collection-visit.dto';

export const COLLECTION_VISITS_LINK = '/collection-visits';

/** Visita tal como la ve el frontend (importes como número y fecha "AAAA-MM-DD"). */
export interface CollectionVisitView {
  id: string;
  clientCode: string;
  businessName: string;
  conversationId: string | null;
  scheduledDate: string;
  timeFrom: string;
  timeTo: string;
  address: string;
  contactName: string;
  contactPhone: string | null;
  paymentMethod: CollectionVisit['paymentMethod'];
  amount: number;
  notes: string | null;
  status: CollectionVisitStatus;
  collectorName: string | null;
  collectedAmount: number | null;
  resultNotes: string | null;
  closedAt: string | null;
  createdByAi: boolean;
  createdAt: string;
  updatedAt: string;
}

export const toVisitView = (visit: CollectionVisit): CollectionVisitView => ({
  id: visit.id,
  clientCode: visit.clientCode,
  businessName: visit.businessName,
  conversationId: visit.conversationId,
  scheduledDate: visit.scheduledDate.toISOString().slice(0, 10),
  timeFrom: visit.timeFrom,
  timeTo: visit.timeTo,
  address: visit.address,
  contactName: visit.contactName,
  contactPhone: visit.contactPhone,
  paymentMethod: visit.paymentMethod,
  amount: toAmount(Number(visit.amount)),
  notes: visit.notes,
  status: visit.status,
  collectorName: visit.collectorName,
  collectedAmount:
    visit.collectedAmount === null
      ? null
      : toAmount(Number(visit.collectedAmount)),
  resultNotes: visit.resultNotes,
  closedAt: visit.closedAt?.toISOString() ?? null,
  createdByAi: visit.createdByAi,
  createdAt: visit.createdAt.toISOString(),
  updatedAt: visit.updatedAt.toISOString(),
});

const CLOSED_STATUSES: CollectionVisitStatus[] = [
  CollectionVisitStatus.COLLECTED,
  CollectionVisitStatus.NOT_COLLECTED,
  CollectionVisitStatus.CANCELLED,
];

const formatDate = (date: Date) =>
  date.toISOString().slice(0, 10).split('-').reverse().join('/');

/** Texto vacío se guarda como null (borra el dato). */
const optional = (value: string | undefined) =>
  value === undefined ? undefined : value.trim() || null;

/**
 * Agenda de cobros (módulo Cobranzas): visitas a domicilio que coordina la IA por WhatsApp y que la
 * encargada de cobranzas reprograma, asigna y cierra. Cada cliente tiene a lo sumo una visita programada.
 */
@Injectable()
export class CollectionVisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** Visita programada de un cliente, si tiene (la IA la ve para no duplicarla y poder reprogramarla). */
  findScheduled(tenantId: string, clientCode: string) {
    return this.prisma.collectionVisit.findFirst({
      where: { tenantId, clientCode, status: CollectionVisitStatus.SCHEDULED },
      orderBy: { scheduledDate: 'asc' },
    });
  }

  /**
   * Registra la visita que coordinó la IA. Si el cliente ya tenía una programada, la reprograma con los
   * datos nuevos en vez de crear otra.
   */
  async scheduleFromAi(params: {
    tenantId: string;
    conversationId: string;
    clientCode: string;
    businessName: string;
    visit: CollectionVisitData;
  }): Promise<CollectionVisitView> {
    const { tenantId, conversationId, clientCode, businessName, visit } =
      params;
    const existing = await this.findScheduled(tenantId, clientCode);
    const data = { ...visit, businessName, conversationId };
    const saved = existing
      ? await this.prisma.collectionVisit.update({
          where: { id: existing.id },
          data,
        })
      : await this.prisma.collectionVisit.create({
          data: { tenantId, clientCode, createdByAi: true, ...data },
        });

    await this.auditService.log({
      tenantId,
      action: existing
        ? 'COLLECTION_VISIT_RESCHEDULED_BY_AI'
        : 'COLLECTION_VISIT_SCHEDULED_BY_AI',
      entity: 'CollectionVisit',
      entityId: saved.id,
      payload: {
        clientCode,
        conversationId,
        scheduledDate: visit.scheduledDate.toISOString().slice(0, 10),
        timeFrom: visit.timeFrom,
        timeTo: visit.timeTo,
        amount: visit.amount,
      },
    });
    await this.notificationsService.notify({
      tenantId,
      area: AgentArea.COLLECTIONS,
      type: 'collections.visit_scheduled',
      title: existing
        ? `Visita de cobro reprogramada: ${businessName}`
        : `Nueva visita de cobro: ${businessName}`,
      body: `${formatDate(visit.scheduledDate)} de ${visit.timeFrom} a ${visit.timeTo} · ${visit.address}`,
      link: COLLECTION_VISITS_LINK,
    });
    return toVisitView(saved);
  }

  /** Agenda de la empresa: las programadas primero (por fecha) y después las cerradas más recientes. */
  async list(tenantId: string) {
    const visits = await this.prisma.collectionVisit.findMany({
      where: { tenantId },
      orderBy: [{ scheduledDate: 'asc' }, { timeFrom: 'asc' }],
      take: 1000,
    });
    return visits.map(toVisitView);
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateCollectionVisitDto,
    userId?: string,
  ): Promise<CollectionVisitView> {
    const existing = await this.prisma.collectionVisit.findFirst({
      where: { id, tenantId },
    });
    if (!existing) throw new NotFoundException('Visita de cobro no encontrada');

    const timeFrom = dto.timeFrom ?? existing.timeFrom;
    const timeTo = dto.timeTo ?? existing.timeTo;
    if (timeFrom >= timeTo) {
      throw new BadRequestException(
        'La hora de inicio debe ser anterior a la de fin',
      );
    }
    if (dto.contactName !== undefined && !dto.contactName.trim()) {
      throw new BadRequestException('Indicá la persona que atiende');
    }
    if (dto.address !== undefined && !dto.address.trim()) {
      throw new BadRequestException('Indicá la dirección de la visita');
    }

    const status = dto.status ?? existing.status;
    const closing =
      dto.status !== undefined &&
      dto.status !== existing.status &&
      CLOSED_STATUSES.includes(dto.status);
    const data: Prisma.CollectionVisitUpdateInput = {
      status,
      ...(dto.scheduledDate
        ? { scheduledDate: new Date(`${dto.scheduledDate}T00:00:00.000Z`) }
        : {}),
      timeFrom,
      timeTo,
      ...(dto.address !== undefined ? { address: dto.address.trim() } : {}),
      ...(dto.contactName !== undefined
        ? { contactName: dto.contactName.trim() }
        : {}),
      contactPhone: optional(dto.contactPhone),
      ...(dto.paymentMethod ? { paymentMethod: dto.paymentMethod } : {}),
      ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
      notes: optional(dto.notes),
      collectorName: optional(dto.collectorName),
      ...(dto.collectedAmount !== undefined
        ? { collectedAmount: dto.collectedAmount }
        : {}),
      resultNotes: optional(dto.resultNotes),
      closedAt: CLOSED_STATUSES.includes(status)
        ? closing
          ? new Date()
          : existing.closedAt
        : null,
    };
    const saved = await this.prisma.collectionVisit.update({
      where: { id },
      data,
    });

    await this.auditService.log({
      tenantId,
      ...(userId ? { userId } : {}),
      action: 'COLLECTION_VISIT_UPDATED',
      entity: 'CollectionVisit',
      entityId: id,
      payload: { ...dto },
    });
    return toVisitView(saved);
  }
}
