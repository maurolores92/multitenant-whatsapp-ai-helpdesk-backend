import { ErpContractKind, ErpMachineSnapshot } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CoverageOverride,
  EquipmentCoverage,
  coverageFromEquipmentSpecs,
  isRentalContract,
  resolveEffectiveCoverage,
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

/** Campos de la excepción de cobertura (EquipmentCoverageOverride) que usan la derivación y la IA. */
export const COVERAGE_OVERRIDE_SELECT = {
  includesTechnicalService: true,
  includesParts: true,
  includesToner: true,
} as const;

/** Snapshot con la excepción de su equipo (si el equipo existe y tiene una). */
const SNAPSHOT_WITH_OVERRIDE_SELECT = {
  ...SNAPSHOT_COVERAGE_SELECT,
  equipment: {
    select: { coverageOverride: { select: COVERAGE_OVERRIDE_SELECT } },
  },
} as const;

const isSnapshotRental = (snapshot: SnapshotCoverageFields): boolean =>
  snapshot.contractKind === ErpContractKind.RENTAL ||
  isRentalContract(snapshot.contractTypeName, snapshot.contractTypeSlug);

const toCoverage = (
  snapshot: SnapshotCoverageFields,
  override?: CoverageOverride | null,
): EquipmentCoverage => ({
  contractKind: snapshot.contractKind,
  includesToner: snapshot.includesToner,
  includesParts: snapshot.includesParts,
  isRental: isSnapshotRental(snapshot),
  override: override ?? null,
});

const withOverride = (
  coverage: EquipmentCoverage | null,
  override: CoverageOverride | null,
): EquipmentCoverage | null =>
  coverage
    ? { ...coverage, override }
    : override
      ? {
          contractKind: null,
          includesToner: null,
          includesParts: null,
          override,
        }
      : null;

/**
 * Cobertura del equipo: snapshot del ERP o, si todavía no tiene, sus `specifications`, con la
 * excepción cargada en WhatsApp IA si la hay.
 */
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
      coverageOverride: { select: COVERAGE_OVERRIDE_SELECT },
    },
  });
  if (!equipment) return null;
  return equipment.snapshot
    ? toCoverage(equipment.snapshot, equipment.coverageOverride)
    : withOverride(
        coverageFromEquipmentSpecs(equipment.specifications),
        equipment.coverageOverride,
      );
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
      select: SNAPSHOT_WITH_OVERRIDE_SELECT,
    }),
    prisma.equipment.findMany({
      where: {
        tenantId,
        customerId,
        status: { not: 'DECOMMISSIONED' },
        snapshot: null,
      },
      select: {
        specifications: true,
        coverageOverride: { select: COVERAGE_OVERRIDE_SELECT },
      },
    }),
  ]);

  return [
    ...snapshots.map((snapshot) =>
      toCoverage(snapshot, snapshot.equipment?.coverageOverride),
    ),
    ...equipments
      .map((equipment) =>
        withOverride(
          coverageFromEquipmentSpecs(equipment.specifications),
          equipment.coverageOverride,
        ),
      )
      .filter((coverage): coverage is EquipmentCoverage => coverage !== null),
  ];
}

const yesNo = (value: boolean) => (value ? 'SÍ' : 'NO');

const KIND_LABEL: Record<ErpContractKind, string> = {
  SUBSCRIBER: 'Abonado',
  TYM: 'TyM (paga insumos, repuestos y servicio aparte)',
  RENTAL: 'Alquilado',
  OTHER: 'otro tipo de contrato',
};

/**
 * Descripción de la cobertura de un equipo para el contexto de la IA. Muestra la cobertura final:
 * la excepción cargada en WhatsApp IA manda sobre lo que dice el ERP.
 */
export function describeSnapshotCoverage(
  snapshot: SnapshotCoverageFields,
  override?: CoverageOverride | null,
): string {
  const isRental = isSnapshotRental(snapshot);
  const kind = isRental ? ErpContractKind.RENTAL : snapshot.contractKind;
  const coverage = resolveEffectiveCoverage(
    { ...snapshot, contractKind: kind, isRental },
    override,
  );
  const showCoverage = kind !== ErpContractKind.TYM || coverage.hasOverride;
  const parts = [
    `Contrato: ${snapshot.contractTypeName || 'sin tipo'} (${KIND_LABEL[kind]})`,
    showCoverage
      ? `Incluye servicio técnico: ${yesNo(coverage.technicalService)}, repuestos: ${yesNo(
          coverage.parts,
        )}, tóner: ${yesNo(coverage.toner)}${
          coverage.hasOverride ? ' (excepción para este equipo)' : ''
        }`
      : null,
    snapshot.contractStatus && snapshot.contractStatus !== 'ACTIVE'
      ? `Estado del contrato: ${snapshot.contractStatus === 'SUSPENDED' ? 'SUSPENDIDO' : snapshot.contractStatus}`
      : null,
  ];
  return parts.filter(Boolean).join(', ');
}

/** Excepción de un equipo sin snapshot, para el contexto de la IA. null si no tiene. */
export function describeCoverageOverride(
  override: CoverageOverride | null | undefined,
): string | null {
  if (!override) return null;
  const items = [
    ['servicio técnico', override.includesTechnicalService],
    ['repuestos', override.includesParts],
    ['tóner', override.includesToner],
  ]
    .filter(([, value]) => typeof value === 'boolean')
    .map(([label, value]) => `${label as string}: ${yesNo(value as boolean)}`);
  return items.length > 0
    ? `Excepción para este equipo, incluye ${items.join(', ')}`
    : null;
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
    select: SNAPSHOT_WITH_OVERRIDE_SELECT,
  });
  if (snapshots.length === 0) return null;

  const groups = new Map<string, number>();
  for (const snapshot of snapshots) {
    const key = describeSnapshotCoverage(
      snapshot,
      snapshot.equipment?.coverageOverride,
    );
    groups.set(key, (groups.get(key) || 0) + 1);
  }

  return Array.from(groups.entries())
    .map(
      ([description, count]) =>
        `${count} equipo${count === 1 ? '' : 's'} → ${description}`,
    )
    .join('\n');
}
