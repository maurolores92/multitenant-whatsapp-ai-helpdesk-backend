import { EquipmentStatus, ErpContractKind, Prisma } from '@prisma/client';
import { isRentalContract } from '../ai/ticket-category.policy';
import { NormalizedErpEquipment } from './erp-mapper.helper';

/** Fila lista para guardar en `ErpMachineSnapshot` (sin tenant ni vínculos locales). */
export interface NormalizedMachineSnapshot {
  erpMachineId: number;
  codClient: string | null;
  internalCode: string | null;
  serialNumber: string | null;
  brand: string | null;
  model: string | null;
  machineStatus: string;
  contractTypeName: string | null;
  contractTypeSlug: string | null;
  contractKind: ErpContractKind;
  includesTechnicalService: boolean;
  includesParts: boolean;
  includesToner: boolean;
  contractStatus: string | null;
  fixedCopies: number | null;
  contracts: Prisma.InputJsonValue | null;
  erpUpdatedAt: Date | null;
}

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};

const text = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const clean = String(value).trim();
  return clean ? clean : null;
};

const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const KIND_BY_ERP_VALUE: Record<string, ErpContractKind> = {
  SUBSCRIBER: ErpContractKind.SUBSCRIBER,
  TYM: ErpContractKind.TYM,
  RENTAL: ErpContractKind.RENTAL,
  OTHER: ErpContractKind.OTHER,
};

/** Respaldo si el ERP no informa `kind`: se deduce del nombre/slug del tipo de máquina. */
const inferKind = (
  slug: string | null,
  name: string | null,
): ErpContractKind => {
  const label = `${slug || ''} ${name || ''}`.toLowerCase();
  if (/abonado/.test(label)) return ErpContractKind.SUBSCRIBER;
  if (/\btym\b|cliente-tym/.test(label)) return ErpContractKind.TYM;
  if (isRentalContract(label)) return ErpContractKind.RENTAL;
  return ErpContractKind.OTHER;
};

/**
 * Elige el contrato que describe al equipo: primero uno ACTIVO (el de blanco y negro antes que el
 * de color), si no hay, el primero que venga (p. ej. SUSPENDIDO).
 */
const pickMainContract = (contracts: UnknownRecord[]): UnknownRecord | null => {
  const active = contracts.filter(
    (c) => text(c.status)?.toUpperCase() === 'ACTIVE',
  );
  const pool = active.length > 0 ? active : contracts;
  return pool.find((c) => !c.isColor) || pool[0] || null;
};

/**
 * Normaliza un elemento de GET /integrations/whatsapp/machines (o /machines/:id) de HelpCopies ERP.
 * Devuelve null si no trae un ID de máquina válido.
 */
export function mapErpMachineSnapshot(
  row: UnknownRecord,
): NormalizedMachineSnapshot | null {
  const erpMachineId = Number(row?.machineId);
  if (!Number.isInteger(erpMachineId) || erpMachineId <= 0) return null;

  const contractType = asRecord(row.contractType);
  const contractTypeName = text(contractType.name);
  const contractTypeSlug = text(contractType.slug);
  const erpKind =
    KIND_BY_ERP_VALUE[text(contractType.kind)?.toUpperCase() ?? ''] ??
    inferKind(contractTypeSlug, contractTypeName);
  // Un ERP anterior a la clase RENTAL informa a los alquilados como OTHER
  const kind =
    erpKind === ErpContractKind.OTHER &&
    isRentalContract(contractTypeName, contractTypeSlug)
      ? ErpContractKind.RENTAL
      : erpKind;

  const contracts = Array.isArray(row.contracts)
    ? row.contracts.map(asRecord)
    : [];
  const mainContract = pickMainContract(contracts);
  const coverage = asRecord(row.coverage);
  // Un alquilado ya paga todo: incluye servicio técnico, repuestos y tóner aunque el ERP no lo marque
  const isRental = kind === ErpContractKind.RENTAL;
  const fixedCopies = mainContract ? Number(mainContract.fixedCopies) : NaN;

  return {
    erpMachineId,
    codClient: text(asRecord(row.client).codClient),
    internalCode: text(row.code),
    serialNumber: text(row.serialNumber),
    brand: text(row.brand),
    model: text(row.model),
    machineStatus: text(row.status) || 'ACTIVE',
    contractTypeName,
    contractTypeSlug,
    contractKind: kind,
    includesTechnicalService: isRental || coverage.technicalService === true,
    includesParts: isRental || coverage.parts === true,
    includesToner: isRental || coverage.toner === true,
    contractStatus: text(mainContract?.status),
    fixedCopies: Number.isFinite(fixedCopies) ? fixedCopies : null,
    contracts:
      contracts.length > 0 ? (contracts as Prisma.InputJsonValue) : null,
    erpUpdatedAt: toDate(row.updatedAt),
  };
}

/**
 * Equipo local (tabla `equipments`) a partir de la misma fila de /integrations/whatsapp/machines.
 * Mantiene el formato que usaba /machines: `externalCode` = ID de máquina del ERP, nombre con
 * "(ID N°)" (el "ID del Equipo" del ERP, `machine.code`) y `specifications.internalCode`/`erpId`,
 * que usa la búsqueda de equipos de la IA.
 */
export function mapErpMachineToEquipment(
  row: UnknownRecord,
): NormalizedErpEquipment | null {
  const snapshot = mapErpMachineSnapshot(row);
  if (!snapshot?.codClient) return null;

  const contractType = asRecord(row.contractType);
  const displayName =
    [snapshot.brand, snapshot.model].filter(Boolean).join(' ') ||
    snapshot.contractTypeName ||
    `Equipo #${snapshot.internalCode || snapshot.erpMachineId}`;

  return {
    externalCode: String(snapshot.erpMachineId),
    clientCode: snapshot.codClient,
    name: snapshot.internalCode
      ? `${displayName} (ID ${snapshot.internalCode})`
      : displayName,
    brand: snapshot.brand,
    model: snapshot.model,
    serialNumber: snapshot.serialNumber,
    status:
      snapshot.machineStatus.toUpperCase() === 'INACTIVE'
        ? EquipmentStatus.DECOMMISSIONED
        : EquipmentStatus.ACTIVE,
    notes: null,
    specifications: {
      erpId: snapshot.erpMachineId,
      internalCode: snapshot.internalCode,
      machineType: snapshot.contractTypeName,
      machineTypeCode: text(contractType.slug),
      hasContract: contractType.hasContract === true,
      address: text(row.address),
      location: text(row.location),
      isColor: row.isColor === true,
      includeTechnicalService: snapshot.includesTechnicalService,
      includeParts: snapshot.includesParts,
      includeToner: snapshot.includesToner,
    },
    embeddedClient: asRecord(row.client),
  };
}
