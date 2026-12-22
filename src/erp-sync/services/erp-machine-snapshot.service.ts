import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { mapErpMachineSnapshot } from '../erp-machine-snapshot.mapper';
import { normalizeClientCodeKey } from '../erp-mapper.helper';

export interface SnapshotSaveResult {
  saved: number;
  skipped: number;
  removed: number;
}

/**
 * Guarda la foto de equipos del ERP (tipo de contrato + cobertura) en `ErpMachineSnapshot`
 * y la vincula con el equipo y el cliente locales por ID de máquina y código de cliente.
 */
@Injectable()
export class ErpMachineSnapshotService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * @param replaceMissing true en la sincronización completa: borra los equipos que el ERP ya no
   * devuelve (dados de baja o sin cliente). false al refrescar un solo equipo.
   */
  async saveSnapshots(
    tenantId: string,
    rows: Record<string, unknown>[],
    { replaceMissing }: { replaceMissing: boolean },
  ): Promise<SnapshotSaveResult> {
    const mapped = rows
      .map(mapErpMachineSnapshot)
      .filter((row) => row !== null);
    const result: SnapshotSaveResult = {
      saved: 0,
      skipped: rows.length - mapped.length,
      removed: 0,
    };
    if (mapped.length === 0 && !replaceMissing) return result;

    const equipmentByMachineId = await this.findEquipmentsByMachineId(
      tenantId,
      mapped.map((row) => row.erpMachineId),
    );
    const customerIdByCode = await this.findCustomersByCode(
      tenantId,
      mapped
        .map((row) => row.codClient)
        .filter((code): code is string => Boolean(code)),
    );
    const linkedEquipmentIds = new Set<string>();

    for (const row of mapped) {
      const equipment = equipmentByMachineId.get(row.erpMachineId);
      const equipmentId =
        equipment && !linkedEquipmentIds.has(equipment.id)
          ? equipment.id
          : null;
      if (equipmentId) linkedEquipmentIds.add(equipmentId);

      const customerId =
        equipment?.customerId ||
        (row.codClient
          ? customerIdByCode.get(normalizeClientCodeKey(row.codClient))
          : undefined) ||
        null;

      const data = {
        equipmentId,
        customerId,
        codClient: row.codClient,
        internalCode: row.internalCode,
        serialNumber: row.serialNumber,
        brand: row.brand,
        model: row.model,
        machineStatus: row.machineStatus,
        contractTypeName: row.contractTypeName,
        contractTypeSlug: row.contractTypeSlug,
        contractKind: row.contractKind,
        includesTechnicalService: row.includesTechnicalService,
        includesParts: row.includesParts,
        includesToner: row.includesToner,
        contractStatus: row.contractStatus,
        fixedCopies: row.fixedCopies,
        contracts: row.contracts ?? Prisma.DbNull,
        erpUpdatedAt: row.erpUpdatedAt,
        syncedAt: new Date(),
      };

      await this.prisma.erpMachineSnapshot.upsert({
        where: {
          tenantId_erpMachineId: { tenantId, erpMachineId: row.erpMachineId },
        },
        create: { tenantId, erpMachineId: row.erpMachineId, ...data },
        update: data,
      });
      result.saved++;
    }

    if (replaceMissing) {
      const removed = await this.prisma.erpMachineSnapshot.deleteMany({
        where: {
          tenantId,
          erpMachineId: { notIn: mapped.map((row) => row.erpMachineId) },
        },
      });
      result.removed = removed.count;
    }

    return result;
  }

  /** Equipos locales sincronizados desde /machines: su `externalCode` es el ID de máquina del ERP. */
  private async findEquipmentsByMachineId(
    tenantId: string,
    machineIds: number[],
  ) {
    const map = new Map<number, { id: string; customerId: string }>();
    if (machineIds.length === 0) return map;

    const equipments = await this.prisma.equipment.findMany({
      where: { tenantId, externalCode: { in: machineIds.map(String) } },
      select: { id: true, externalCode: true, customerId: true },
    });
    for (const equipment of equipments) {
      map.set(Number(equipment.externalCode), {
        id: equipment.id,
        customerId: equipment.customerId,
      });
    }
    return map;
  }

  /** Clientes locales por código de cliente, sin importar los ceros a la izquierda. */
  private async findCustomersByCode(tenantId: string, codes: string[]) {
    const map = new Map<string, string>();
    if (codes.length === 0) return map;

    const variants = new Set<string>();
    for (const code of codes) {
      variants.add(code.trim());
      variants.add(normalizeClientCodeKey(code));
      variants.add(normalizeClientCodeKey(code).padStart(6, '0'));
    }
    const customers = await this.prisma.customer.findMany({
      where: { tenantId, externalCode: { in: Array.from(variants) } },
      select: { id: true, externalCode: true },
    });
    for (const customer of customers) {
      if (customer.externalCode)
        map.set(normalizeClientCodeKey(customer.externalCode), customer.id);
    }
    return map;
  }
}
