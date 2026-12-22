import { ErpContractKind, ErpMachineSnapshot, Prisma } from '@prisma/client';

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

export interface CustomerEquipmentRow {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  internalCode: string | null;
  status: string;
  address: string | null;
  location: string | null;
  contract: EquipmentContract | null;
}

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
  contractKind: snapshot.contractKind,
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
}): CustomerEquipmentRow => {
  const specs = asRecord(equipment.specifications);
  return {
    id: equipment.id,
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
  };
};

/** Máquina que vino en el snapshot pero todavía no tiene equipo local. */
export const toSnapshotOnlyRow = (
  snapshot: ErpMachineSnapshot,
): CustomerEquipmentRow => ({
  id: snapshot.id,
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
      byName.set(name, { name, kind: snapshot.contractKind });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** Clases de contrato distintas de un cliente, en orden estable. */
export const distinctContractKinds = (
  snapshots: Array<{ contractKind: ErpContractKind }>,
): ErpContractKind[] => {
  const order: ErpContractKind[] = [
    ErpContractKind.SUBSCRIBER,
    ErpContractKind.TYM,
    ErpContractKind.OTHER,
  ];
  const present = new Set(snapshots.map((s) => s.contractKind));
  return order.filter((kind) => present.has(kind));
};
