import { TicketCategory, TicketReason } from '@prisma/client';

export interface EquipmentContractSpecs {
  machineType?: string | null;
  contractType?: string | null;
  hasContract?: boolean | null;
  includeToner?: boolean | null;
  includeParts?: boolean | null;
  includeTechnicalService?: boolean | null;
}

const TYM_CONTRACT_PATTERN = /\btym(?:\s*[12])?\b/i;

/**
 * Extrae el resumen de contrato/cobertura desde `equipment.specifications` (sincronizado del ERP).
 */
export const readEquipmentContractSpecs = (
  raw: unknown,
): EquipmentContractSpecs => {
  if (!raw || typeof raw !== 'object') return {};
  const specs = raw as Record<string, unknown>;

  return {
    machineType:
      typeof specs.machineType === 'string' && specs.machineType.trim()
        ? specs.machineType.trim()
        : null,
    contractType:
      typeof specs.contractType === 'string' && specs.contractType.trim()
        ? specs.contractType.trim()
        : null,
    hasContract:
      typeof specs.hasContract === 'boolean' ? specs.hasContract : null,
    includeToner:
      typeof specs.includeToner === 'boolean' ? specs.includeToner : null,
    includeParts:
      typeof specs.includeParts === 'boolean' ? specs.includeParts : null,
    includeTechnicalService:
      typeof specs.includeTechnicalService === 'boolean'
        ? specs.includeTechnicalService
        : null,
  };
};

/**
 * Determina si un equipo del ERP corresponde a compra de insumos (TyM 1/2 o sin tóner incluido).
 * Un equipo con `includeToner === true` (Full Service / abono con tóner) nunca va a Insumos.
 */
export const equipmentRequiresSuppliesPurchase = (
  rawSpecs: unknown,
): boolean => {
  const specs = readEquipmentContractSpecs(rawSpecs);
  if (specs.includeToner === true) return false;

  const contractLabel = specs.machineType || specs.contractType || '';
  if (TYM_CONTRACT_PATTERN.test(contractLabel)) return true;

  if (specs.includeToner === false || specs.hasContract === false) return true;

  return false;
};

/**
 * Clasifica un ticket generado por IA en Soporte Técnico o Insumos:
 * - Si el equipo del ERP incluye tóner (Full Service), siempre va a TECHNICAL_SUPPORT.
 * - Si el motivo es compra/pedido de insumos (TONER_SUPPLIES o categoría SUPPLIES) y el cliente
 *   no está registrado o el equipo es TyM 1/2 (sin tóner incluido), va a SUPPLIES.
 * - Cualquier falla técnica o mantenimiento siempre va a TECHNICAL_SUPPORT.
 */
export const resolveTicketCategory = (params: {
  aiRequestedCategory?: TicketCategory | null;
  ticketReason?: TicketReason | null;
  equipment?: { specifications?: unknown } | null;
  isUnregisteredCustomer?: boolean;
}): TicketCategory => {
  const specs = readEquipmentContractSpecs(params.equipment?.specifications);

  // Full Service / contrato con tóner incluido nunca va a la pantalla de compra de Insumos
  if (params.equipment && specs.includeToner === true) {
    return TicketCategory.TECHNICAL_SUPPORT;
  }

  const isSuppliesIntent =
    params.ticketReason === TicketReason.TONER_SUPPLIES ||
    params.aiRequestedCategory === TicketCategory.SUPPLIES;

  if (!isSuppliesIntent) {
    return TicketCategory.TECHNICAL_SUPPORT;
  }

  if (params.isUnregisteredCustomer || !params.equipment) {
    return TicketCategory.SUPPLIES;
  }

  if (equipmentRequiresSuppliesPurchase(params.equipment.specifications)) {
    return TicketCategory.SUPPLIES;
  }

  return TicketCategory.TECHNICAL_SUPPORT;
};
