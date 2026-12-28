import { ErpContractKind, ErpMachineSnapshot } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  EquipmentCoverage,
  coverageFromEquipmentSpecs,
  isRentalContract,
} from './ticket-category.policy';

type SnapshotCoverageFields = Pick<
  ErpMachineSnapshot,
  | 'contractKind'
  | 'contractTypeName'
  | 'contractTypeSlug'
  | 'includesTechnicalService'
  | 'includesParts'
  | 'includesToner'
  | 'contractStatus'
>;

const SNAPSHOT_COVERAGE_SELECT = {
  contractKind: true,
  contractTypeName: true,
  contractTypeSlug: true,
  includesTechnicalService: true,
  includesParts: true,
  includesToner: true,
  contractStatus: true,
} as const;

const toCoverage = (snapshot: SnapshotCoverageFields): EquipmentCoverage => ({
  contractKind: snapshot.contractKind,
  includesToner: snapshot.includesToner,
  includesParts: snapshot.includesParts,
  isRental: isRentalContract(
    snapshot.contractTypeName,
    snapshot.contractTypeSlug,
  ),
});

/** Cobertura del equipo: snapshot del ERP o, si todavía no tiene, sus `specifications`. */
export async function loadEquipmentCoverage(
  prisma: PrismaService,
  tenantId: string,
  equipmentId: string,
): Promise<EquipmentCoverage | null> {
  const equipment = await prisma.equipment.findFirst({
    where: { id: equipmentId, tenantId },
    select: {
      specifications: true,
      snapshot: { select: SNAPSHOT_COVERAGE_SELECT },
    },
  });
  if (!equipment) return null;
  return equipment.snapshot
    ? toCoverage(equipment.snapshot)
    : coverageFromEquipmentSpecs(equipment.specifications);
}

/** Cobertura de todos los equipos activos del cliente (snapshot o, como respaldo, `specifications`). */
export async function loadCustomerCoverages(
  prisma: PrismaService,
  tenantId: string,
  customerId: string,
): Promise<EquipmentCoverage[]> {
  const [snapshots, equipments] = await Promise.all([
    prisma.erpMachineSnapshot.findMany({
      where: { tenantId, customerId, machineStatus: { not: 'INACTIVE' } },
      select: { equipmentId: true, ...SNAPSHOT_COVERAGE_SELECT },
    }),
    prisma.equipment.findMany({
      where: {
        tenantId,
        customerId,
        status: { not: 'DECOMMISSIONED' },
        snapshot: null,
      },
      select: { specifications: true },
    }),
  ]);

  return [
    ...snapshots.map(toCoverage),
    ...equipments
      .map((equipment) => coverageFromEquipmentSpecs(equipment.specifications))
      .filter((coverage): coverage is EquipmentCoverage => coverage !== null),
  ];
}

const yesNo = (value: boolean) => (value ? 'SÍ' : 'NO');

const KIND_LABEL: Record<ErpContractKind, string> = {
  SUBSCRIBER: 'Abonado',
  TYM: 'TyM (paga insumos, repuestos y servicio aparte)',
  OTHER: 'otro tipo de contrato',
};

/** Descripción de la cobertura de un equipo para el contexto de la IA. */
export function describeSnapshotCoverage(
  snapshot: SnapshotCoverageFields,
): string {
  const isRental = isRentalContract(
    snapshot.contractTypeName,
    snapshot.contractTypeSlug,
  );
  const parts = [
    isRental
      ? `Contrato: ${snapshot.contractTypeName} (Alquilado)`
      : `Contrato: ${snapshot.contractTypeName || 'sin tipo'} (${KIND_LABEL[snapshot.contractKind]})`,
    isRental
      ? 'Incluye servicio técnico: SÍ, repuestos: SÍ, tóner: SÍ'
      : snapshot.contractKind === ErpContractKind.TYM
        ? null
        : `Incluye servicio técnico: ${yesNo(snapshot.includesTechnicalService)}, repuestos: ${yesNo(
            snapshot.includesParts,
          )}, tóner: ${yesNo(snapshot.includesToner)}`,
    snapshot.contractStatus && snapshot.contractStatus !== 'ACTIVE'
      ? `Estado del contrato: ${snapshot.contractStatus === 'SUSPENDED' ? 'SUSPENDIDO' : snapshot.contractStatus}`
      : null,
  ];
  return parts.filter(Boolean).join(', ');
}

/**
 * Resumen de los contratos de un cliente registrado, para que la IA sepa qué cubre sin pedir el
 * equipo cuando no hace falta. Ej.: "2 equipos CLIENTE ABONADO 1 (incluye técnico SÍ, ...) | 1 equipo CLIENTE TYM 1".
 */
export async function buildCustomerCoverageProfile(
  prisma: PrismaService,
  tenantId: string,
  customerId: string,
): Promise<string | null> {
  const snapshots = await prisma.erpMachineSnapshot.findMany({
    where: { tenantId, customerId, machineStatus: { not: 'INACTIVE' } },
    select: SNAPSHOT_COVERAGE_SELECT,
  });
  if (snapshots.length === 0) return null;

  const groups = new Map<string, number>();
  for (const snapshot of snapshots) {
    const key = describeSnapshotCoverage(snapshot);
    groups.set(key, (groups.get(key) || 0) + 1);
  }

  return Array.from(groups.entries())
    .map(
      ([description, count]) =>
        `${count} equipo${count === 1 ? '' : 's'} → ${description}`,
    )
    .join('\n');
}
