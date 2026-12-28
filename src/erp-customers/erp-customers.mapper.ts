import {
  EquipmentCoverageOverride,
  ErpContractKind,
  ErpMachineSnapshot,
  Prisma,
} from '@prisma/client';
import {
  EffectiveCoverage,
  isRentalContract,
  resolveEffectiveCoverage,
} from '../ai/ticket-category.policy';

/** Teléfonos que el sync del ERP inventa cuando el cliente no tiene uno (ver normalizeErpPhone). */
const PLACEHOLDER_PHONE_PREFIX = 'erp-sin-tel-';

/** Teléfono para mostrar: null si es un marcador del sync o si se le agregó el código para evitar duplicados. */
export const displayPhone = (phone: string): string | null => {
  if (phone.startsWith(PLACEHOLDER_PHONE_PREFIX)) return null;
  return phone.replace(/-.*$/, '');
};

/** Contratos del ERP tal como se guardaron en el snapshot (sin precios). */
export interface ContractItem {
  id: number | null;
  status: string | null;
  isColor: boolean;
  fixedCopies: number | null;
  contractTypeName: string | null;
  startDate: string | null;
  endDate: string | null;
}

export interface EquipmentContract {
  contractTypeName: string | null;
  contractKind: ErpContractKind;
  includesTechnicalService: boolean;
  includesParts: boolean;
  includesToner: boolean;
  contractStatus: string | null;
  fixedCopies: number | null;
  contracts: ContractItem[];
  syncedAt: Date;
}

/** Excepción de cobertura cargada en WhatsApp IA (null en un ítem = según el ERP). */
export interface EquipmentCoverageOverrideView {
  includesTechnicalService: boolean | null;
  includesParts: boolean | null;
  includesToner: boolean | null;
  note: string | null;
  updatedAt: Date;
}

export interface CustomerEquipmentRow {
  id: string;
  /** false: máquina del ERP sin equipo local todavía (no admite excepciones). */
  isLocalEquipment: boolean;
  name: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  internalCode: string | null;
  status: string;
  address: string | null;
  location: string | null;
  contract: EquipmentContract | null;
  /** Lo que cubre el equipo para la IA y la derivación: excepción si la hay, si no el contrato. */
  coverage: EffectiveCoverage | null;
  coverageOverride: EquipmentCoverageOverrideView | null;
}

const toOverrideView = (
  override: EquipmentCoverageOverride | null | undefined,
): EquipmentCoverageOverrideView | null =>
  override
    ? {
        includesTechnicalService: override.includesTechnicalService,
        includesParts: override.includesParts,
        includesToner: override.includesToner,
        note: override.note,
        updatedAt: override.updatedAt,
      }
    : null;

/** Clase del contrato: los alquilados que el ERP todavía informa como OTHER se muestran como RENTAL. */
export const contractKindOf = (snapshot: {
  contractKind: ErpContractKind;
  contractTypeName: string | null;
  contractTypeSlug?: string | null;
}): ErpContractKind =>
  snapshot.contractKind === ErpContractKind.OTHER &&
  isRentalContract(snapshot.contractTypeName, snapshot.contractTypeSlug)
    ? ErpContractKind.RENTAL
    : snapshot.contractKind;

/** Cobertura final del equipo: la excepción manda; sin snapshot ni excepción no se sabe. */
export const toEffectiveCoverage = (
  snapshot: ErpMachineSnapshot | null,
  override: EquipmentCoverageOverride | null | undefined,
): EffectiveCoverage | null => {
  if (!snapshot && !override) return null;
  return resolveEffectiveCoverage(
    snapshot
      ? { ...snapshot, contractKind: contractKindOf(snapshot) }
      : {
          contractKind: null,
          includesTechnicalService: null,
          includesParts: null,
          includesToner: null,
        },
    override,
  );
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim() || null
    : null;

const toContractItems = (raw: Prisma.JsonValue | null): ContractItem[] =>
  Array.isArray(raw)
    ? raw.map((item) => {
        const contract = asRecord(item);
        const fixedCopies = Number(contract.fixedCopies);
        return {
          id: typeof contract.id === 'number' ? contract.id : null,
          status: text(contract.status),
          isColor: contract.isColor === true,
          fixedCopies: Number.isFinite(fixedCopies) ? fixedCopies : null,
          contractTypeName: text(contract.contractTypeName),
          startDate: text(contract.startDate),
          endDate: text(contract.endDate),
        };
      })
    : [];

export const toEquipmentContract = (
  snapshot: ErpMachineSnapshot,
): EquipmentContract => ({
  contractTypeName: snapshot.contractTypeName,
  contractKind: contractKindOf(snapshot),
  includesTechnicalService: snapshot.includesTechnicalService,
  includesParts: snapshot.includesParts,
  includesToner: snapshot.includesToner,
  contractStatus: snapshot.contractStatus,
  fixedCopies: snapshot.fixedCopies,
  contracts: toContractItems(snapshot.contracts),
  syncedAt: snapshot.syncedAt,
});

/** Equipo local (sincronizado de /machines) con su contrato del snapshot. */
export const toEquipmentRow = (equipment: {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  status: string;
  specifications: Prisma.JsonValue | null;
  snapshot: ErpMachineSnapshot | null;
  coverageOverride?: EquipmentCoverageOverride | null;
}): CustomerEquipmentRow => {
  const specs = asRecord(equipment.specifications);
  return {
    id: equipment.id,
    isLocalEquipment: true,
    name: equipment.name,
    brand: equipment.brand,
    model: equipment.model,
    serialNumber: equipment.serialNumber,
    internalCode: text(specs.internalCode),
    status: equipment.status,
    address: text(specs.address),
    location: text(specs.location),
    contract: equipment.snapshot
      ? toEquipmentContract(equipment.snapshot)
      : null,
    coverage: toEffectiveCoverage(
      equipment.snapshot,
      equipment.coverageOverride,
    ),
    coverageOverride: toOverrideView(equipment.coverageOverride),
  };
};

/** Máquina que vino en el snapshot pero todavía no tiene equipo local. */
export const toSnapshotOnlyRow = (
  snapshot: ErpMachineSnapshot,
): CustomerEquipmentRow => ({
  id: snapshot.id,
  isLocalEquipment: false,
  name:
    [snapshot.brand, snapshot.model].filter(Boolean).join(' ') ||
    `Equipo ERP #${snapshot.erpMachineId}`,
  brand: snapshot.brand,
  model: snapshot.model,
  serialNumber: snapshot.serialNumber,
  internalCode: snapshot.internalCode,
  status: snapshot.machineStatus,
  address: null,
  location: null,
  contract: toEquipmentContract(snapshot),
  coverage: toEffectiveCoverage(snapshot, null),
  coverageOverride: null,
});

/** Tipo de contrato del ERP (tipo de máquina) con su clase: "CLIENTE ABONADO 2" → SUBSCRIBER. */
export interface ContractTypeTag {
  name: string;
  kind: ErpContractKind;
}

/** Tipos de contrato distintos de los equipos de un cliente, por nombre. Los equipos sin tipo no suman. */
export const distinctContractTypes = (
  snapshots: Array<{
    contractTypeName: string | null;
    contractKind: ErpContractKind;
  }>,
): ContractTypeTag[] => {
  const byName = new Map<string, ContractTypeTag>();
  for (const snapshot of snapshots) {
    const name = snapshot.contractTypeName?.trim();
    if (name && !byName.has(name)) {
      byName.set(name, { name, kind: contractKindOf(snapshot) });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** Clases de contrato distintas de un cliente, en orden estable. */
export const distinctContractKinds = (
  snapshots: Array<{
    contractKind: ErpContractKind;
    contractTypeName: string | null;
  }>,
): ErpContractKind[] => {
  const order: ErpContractKind[] = [
    ErpContractKind.SUBSCRIBER,
    ErpContractKind.RENTAL,
    ErpContractKind.TYM,
    ErpContractKind.OTHER,
  ];
  const present = new Set(snapshots.map(contractKindOf));
  return order.filter((kind) => present.has(kind));
};
