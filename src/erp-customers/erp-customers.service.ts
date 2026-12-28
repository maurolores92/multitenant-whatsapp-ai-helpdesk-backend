import { Injectable, NotFoundException } from '@nestjs/common';
import {
  EquipmentStatus,
  ErpContractKind,
  Prisma,
  TicketStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ListErpCustomersDto } from './dto/list-erp-customers.dto';
import { UpdateCoverageOverrideDto } from './dto/update-coverage-override.dto';
import {
  contractKindOf,
  displayPhone,
  distinctContractKinds,
  distinctContractTypes,
  toEquipmentRow,
  toSnapshotOnlyRow,
} from './erp-customers.mapper';

const DEFAULT_PAGE_SIZE = 10;
const RECENT_TICKETS = 10;
const CLOSED_TICKET_STATUSES = [TicketStatus.RESOLVED, TicketStatus.CANCELLED];

/**
 * Consulta de clientes, equipos y contratos tal como quedaron guardados en WhatsApp IA en la
 * última sincronización diaria con el ERP. Nunca consulta al ERP.
 */
/** Los equipos dados de baja (inactivos en el ERP) no se muestran. */
const ACTIVE_EQUIPMENT: Prisma.EquipmentWhereInput = {
  status: { not: EquipmentStatus.DECOMMISSIONED },
};

/**
 * Cliente con al menos un equipo para mostrar: uno activo, o una máquina del ERP activa que todavía
 * no tiene equipo local (las dos se listan en el detalle).
 */
const HAS_EQUIPMENT: Prisma.CustomerWhereInput = {
  OR: [
    { equipments: { some: ACTIVE_EQUIPMENT } },
    {
      machineSnapshots: {
        some: { equipmentId: null, machineStatus: { not: 'INACTIVE' } },
      },
    },
  ],
};

@Injectable()
export class ErpCustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(tenantId: string, query: ListErpCustomersDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where = this.buildWhere(tenantId, query);

    const [customers, total, integration] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          externalCode: true,
          name: true,
          companyName: true,
          cuit: true,
          phone: true,
          locality: true,
          machineSnapshots: {
            select: { contractKind: true, contractTypeName: true },
          },
          _count: {
            select: {
              equipments: { where: ACTIVE_EQUIPMENT },
              tickets: { where: { status: { notIn: CLOSED_TICKET_STATUSES } } },
            },
          },
        },
      }),
      this.prisma.customer.count({ where }),
      this.prisma.erpIntegration.findUnique({
        where: { tenantId },
        select: { lastSyncAt: true, lastSyncStatus: true },
      }),
    ]);

    return {
      items: customers.map((customer) => ({
        id: customer.id,
        externalCode: customer.externalCode,
        name: customer.name,
        companyName: customer.companyName,
        cuit: customer.cuit,
        phone: displayPhone(customer.phone),
        locality: customer.locality,
        equipmentsCount: customer._count.equipments,
        openTicketsCount: customer._count.tickets,
        contractKinds: distinctContractKinds(customer.machineSnapshots),
        contractTypes: distinctContractTypes(customer.machineSnapshots),
      })),
      total,
      lastSyncAt: integration?.lastSyncAt ?? null,
      lastSyncStatus: integration?.lastSyncStatus ?? null,
    };
  }

  /** Todos los tipos de contrato que llegaron en la última sincronización, con cuántos equipos tiene cada uno. */
  async contractTypes(tenantId: string) {
    const groups = await this.prisma.erpMachineSnapshot.groupBy({
      by: ['contractTypeName', 'contractKind', 'contractTypeSlug'],
      where: { tenantId, contractTypeName: { not: null } },
      _count: { _all: true },
    });

    const byName = new Map<
      string,
      { name: string; kind: ErpContractKind; equipmentsCount: number }
    >();
    for (const group of groups) {
      const name = group.contractTypeName?.trim();
      if (!name) continue;
      const current = byName.get(name);
      if (current) current.equipmentsCount += group._count._all;
      else
        byName.set(name, {
          name,
          kind: contractKindOf(group),
          equipmentsCount: group._count._all,
        });
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async findOne(tenantId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId },
      include: {
        equipments: {
          where: ACTIVE_EQUIPMENT,
          orderBy: { name: 'asc' },
          include: { snapshot: true, coverageOverride: true },
        },
        machineSnapshots: { where: { equipmentId: null } },
        tickets: {
          orderBy: { createdAt: 'desc' },
          take: RECENT_TICKETS,
          select: {
            id: true,
            title: true,
            category: true,
            status: true,
            serviceOrderNumber: true,
            createdAt: true,
            equipment: { select: { name: true } },
          },
        },
      },
    });
    if (!customer) throw new NotFoundException('Cliente no encontrado');

    return {
      id: customer.id,
      externalCode: customer.externalCode,
      name: customer.name,
      companyName: customer.companyName,
      cuit: customer.cuit,
      phone: displayPhone(customer.phone),
      email: customer.email,
      address: customer.address,
      locality: customer.locality,
      notes: customer.notes,
      updatedAt: customer.updatedAt,
      equipments: [
        ...customer.equipments.map(toEquipmentRow),
        ...customer.machineSnapshots.map(toSnapshotOnlyRow),
      ],
      tickets: customer.tickets.map((ticket) => ({
        id: ticket.id,
        title: ticket.title,
        category: ticket.category,
        status: ticket.status,
        serviceOrderNumber: ticket.serviceOrderNumber,
        createdAt: ticket.createdAt,
        equipmentName: ticket.equipment?.name ?? null,
      })),
    };
  }

  /**
   * Carga, cambia o borra la excepción de cobertura de un equipo. Pisa lo que dice el ERP para
   * decidir entre Soporte Técnico e Insumos y lo que lee la IA. Devuelve el equipo actualizado.
   */
  async updateCoverageOverride(
    tenantId: string,
    equipmentId: string,
    dto: UpdateCoverageOverrideDto,
    actorUserId: string,
  ) {
    const equipment = await this.prisma.equipment.findFirst({
      where: { id: equipmentId, tenantId },
      select: { id: true, name: true, coverageOverride: true },
    });
    if (!equipment) throw new NotFoundException('Equipo no encontrado');

    const values = {
      includesTechnicalService: dto.includesTechnicalService ?? null,
      includesParts: dto.includesParts ?? null,
      includesToner: dto.includesToner ?? null,
    };
    const note = dto.note?.trim() || null;
    const isEmpty = Object.values(values).every((value) => value === null);

    if (isEmpty) {
      await this.prisma.equipmentCoverageOverride.deleteMany({
        where: { tenantId, equipmentId },
      });
    } else {
      await this.prisma.equipmentCoverageOverride.upsert({
        where: { equipmentId },
        create: {
          tenantId,
          equipmentId,
          ...values,
          note,
          updatedById: actorUserId,
        },
        update: { ...values, note, updatedById: actorUserId },
      });
    }

    const before = equipment.coverageOverride;
    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: isEmpty
        ? 'EQUIPMENT_COVERAGE_OVERRIDE_REMOVED'
        : 'EQUIPMENT_COVERAGE_OVERRIDE_UPDATED',
      entity: 'Equipment',
      entityId: equipmentId,
      payload: {
        equipmentName: equipment.name,
        before: before
          ? {
              includesTechnicalService: before.includesTechnicalService,
              includesParts: before.includesParts,
              includesToner: before.includesToner,
              note: before.note,
            }
          : null,
        after: isEmpty ? null : { ...values, note },
      },
    });

    const updated = await this.prisma.equipment.findFirstOrThrow({
      where: { id: equipmentId, tenantId },
      include: { snapshot: true, coverageOverride: true },
    });
    return toEquipmentRow(updated);
  }

  private buildWhere(
    tenantId: string,
    query: ListErpCustomersDto,
  ): Prisma.CustomerWhereInput {
    const search = query.search?.trim();
    const digits = search?.replace(/\D/g, '');
    const isErp = query.origin !== 'whatsapp';
    const withoutEquipment = isErp && query.equipment === 'without';

    return {
      tenantId,
      isActive: true,
      externalCode: isErp ? { not: null } : null,
      // Del ERP se listan los que tienen equipos; los que ya no tienen solo con "Sin contrato"
      ...(isErp
        ? withoutEquipment
          ? { NOT: HAS_EQUIPMENT }
          : { AND: [HAS_EQUIPMENT] }
        : {}),
      ...(!withoutEquipment && (query.contractKind || query.contractType)
        ? {
            machineSnapshots: {
              some: {
                ...(query.contractKind
                  ? { contractKind: query.contractKind }
                  : {}),
                ...(query.contractType
                  ? { contractTypeName: query.contractType }
                  : {}),
              },
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { companyName: { contains: search, mode: 'insensitive' } },
              { externalCode: { contains: search, mode: 'insensitive' } },
              ...(digits
                ? [
                    { cuit: { contains: digits } },
                    { phone: { contains: digits } },
                  ]
                : []),
            ],
          }
        : {}),
    };
  }
}
