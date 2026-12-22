import { Injectable, NotFoundException } from '@nestjs/common';
import { EquipmentStatus, Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListErpCustomersDto } from './dto/list-erp-customers.dto';
import {
  displayPhone,
  distinctContractKinds,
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

@Injectable()
export class ErpCustomersService {
  constructor(private readonly prisma: PrismaService) {}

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
          machineSnapshots: { select: { contractKind: true } },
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
      })),
      total,
      lastSyncAt: integration?.lastSyncAt ?? null,
      lastSyncStatus: integration?.lastSyncStatus ?? null,
    };
  }

  async findOne(tenantId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId },
      include: {
        equipments: {
          where: ACTIVE_EQUIPMENT,
          orderBy: { name: 'asc' },
          include: { snapshot: true },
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

  private buildWhere(
    tenantId: string,
    query: ListErpCustomersDto,
  ): Prisma.CustomerWhereInput {
    const search = query.search?.trim();
    const digits = search?.replace(/\D/g, '');

    return {
      tenantId,
      isActive: true,
      externalCode: query.origin === 'whatsapp' ? null : { not: null },
      ...(query.contractKind
        ? { machineSnapshots: { some: { contractKind: query.contractKind } } }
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
