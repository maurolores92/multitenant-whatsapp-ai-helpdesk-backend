import { ErpContractKind, TicketCategory, TicketReason } from '@prisma/client';

/** Qué pide el cliente cuando no es una falla: tóner/tinta/cartucho o un repuesto (cilindro, rodillo, etc.). */
export type SupplyItem = 'TONER' | 'PARTS';

export const SUPPLY_ITEMS: readonly SupplyItem[] = ['TONER', 'PARTS'];

/**
 * Excepción de cobertura cargada en WhatsApp IA para un equipo (EquipmentCoverageOverride).
 * null en un ítem = se usa lo que dice el ERP.
 */
export interface CoverageOverride {
  includesTechnicalService: boolean | null;
  includesParts: boolean | null;
  includesToner: boolean | null;
}

/** Cobertura de un equipo según el ERP (ver ErpMachineSnapshot). null = dato desconocido. */
export interface EquipmentCoverage {
  contractKind: ErpContractKind | null;
  includesToner: boolean | null;
  includesParts: boolean | null;
  /** Equipo alquilado: el cliente ya paga todo, incluye tóner, repuestos y servicio técnico. */
  isRental?: boolean;
  /** Excepción cargada en WhatsApp IA: manda sobre todo lo demás. */
  override?: CoverageOverride | null;
}

/** Motivos que son una falla o un trabajo técnico: siempre van a Soporte Técnico. */
const TECHNICAL_REASONS = new Set<TicketReason>([
  TicketReason.MECHANICAL_FAILURE,
  TicketReason.ELECTRICAL_ERROR,
  TicketReason.CALIBRATION_SOFTWARE,
  TicketReason.PREVENTIVE_MAINTENANCE,
]);

const TYM_PATTERN = /\btym\b/i;
const SUBSCRIBER_PATTERN = /abonado/i;
// "Alquilado 1/2". No incluye "ALQUILER" ni "ALQUILERES ESPECIALES", que son tipos de facturación.
const RENTAL_PATTERN = /alquilado/i;

/**
 * Respaldo por nombre o código del tipo de máquina para cuando el ERP no informa la clase RENTAL:
 * true si es un alquilado ("Alquilado 1/2"). Un alquilado no paga nada aparte: incluye tóner,
 * repuestos y servicio técnico aunque el ERP no lo marque.
 */
export const isRentalContract = (
  ...labels: (string | null | undefined)[]
): boolean =>
  labels.some((label) => Boolean(label && RENTAL_PATTERN.test(label)));

/**
 * Cobertura a partir de `equipment.specifications` (sincronizado desde /machines). Respaldo para
 * equipos que todavía no tienen snapshot del endpoint de contratos y cobertura.
 */
export const coverageFromEquipmentSpecs = (
  raw: unknown,
): EquipmentCoverage | null => {
  if (!raw || typeof raw !== 'object') return null;
  const specs = raw as Record<string, unknown>;
  const label = typeof specs.machineType === 'string' ? specs.machineType : '';
  const code =
    typeof specs.machineTypeCode === 'string' ? specs.machineTypeCode : null;

  const isRental = isRentalContract(label, code);

  return {
    contractKind: TYM_PATTERN.test(label)
      ? ErpContractKind.TYM
      : SUBSCRIBER_PATTERN.test(label)
        ? ErpContractKind.SUBSCRIBER
        : isRental
          ? ErpContractKind.RENTAL
          : label
            ? ErpContractKind.OTHER
            : null,
    includesToner:
      typeof specs.includeToner === 'boolean' ? specs.includeToner : null,
    includesParts:
      typeof specs.includeParts === 'boolean' ? specs.includeParts : null,
    isRental,
  };
};

const isRentalCoverage = (coverage: {
  contractKind: ErpContractKind | null;
  isRental?: boolean;
}): boolean =>
  coverage.contractKind === ErpContractKind.RENTAL ||
  Boolean(coverage.isRental);

/** Qué cubre el equipo para mostrarlo (IA y pantalla): servicio técnico, repuestos y tóner. */
export interface EffectiveCoverage {
  technicalService: boolean;
  parts: boolean;
  toner: boolean;
  /** true si alguno de los tres viene de una excepción cargada en WhatsApp IA. */
  hasOverride: boolean;
}

/**
 * Cobertura final de un equipo: primero la excepción de WhatsApp IA; si no hay, un alquilado incluye
 * todo, un TyM no incluye nada y un Abonado (u otro tipo) lo que marque el ERP.
 */
export const resolveEffectiveCoverage = (
  base: {
    contractKind: ErpContractKind | null;
    isRental?: boolean;
    includesTechnicalService: boolean | null;
    includesParts: boolean | null;
    includesToner: boolean | null;
  },
  override?: CoverageOverride | null,
): EffectiveCoverage => {
  const fromContract = (erpValue: boolean | null): boolean =>
    isRentalCoverage(base)
      ? true
      : base.contractKind === ErpContractKind.TYM
        ? false
        : erpValue === true;
  const pick = (
    forced: boolean | null | undefined,
    erpValue: boolean | null,
  ): boolean => (typeof forced === 'boolean' ? forced : fromContract(erpValue));

  return {
    technicalService: pick(
      override?.includesTechnicalService,
      base.includesTechnicalService,
    ),
    parts: pick(override?.includesParts, base.includesParts),
    toner: pick(override?.includesToner, base.includesToner),
    hasOverride: [
      override?.includesTechnicalService,
      override?.includesParts,
      override?.includesToner,
    ].some((value) => typeof value === 'boolean'),
  };
};

/**
 * true si el contrato del equipo incluye lo que se pide, false si no, null si no hay datos.
 * Manda la excepción cargada en WhatsApp IA; si no hay, un alquilado siempre incluye todo, un TyM
 * nunca incluye insumos ni repuestos y un Abonado incluye lo que marque el ERP.
 */
export const coverageIncludes = (
  coverage: EquipmentCoverage | null | undefined,
  item: SupplyItem,
): boolean | null => {
  if (!coverage) return null;
  const forced =
    item === 'TONER'
      ? coverage.override?.includesToner
      : coverage.override?.includesParts;
  if (typeof forced === 'boolean') return forced;
  if (isRentalCoverage(coverage)) return true;
  if (coverage.contractKind === ErpContractKind.TYM) return false;
  return item === 'TONER' ? coverage.includesToner : coverage.includesParts;
};

/**
 * Decide si un ticket generado por la IA va a Soporte Técnico o a Insumos:
 * - Una falla siempre va a Soporte Técnico, sea cual sea el contrato.
 * - Un pedido de tóner o repuesto va a Insumos si el contrato no lo incluye (TyM, Abonado que lo paga
 *   aparte) o si el contacto no está registrado; si el contrato lo incluye (Alquilado, Abonado que lo
 *   incluye), va a Soporte Técnico.
 * - Sin equipo identificado se mira el perfil del cliente: si ninguno de sus equipos lo incluye va a
 *   Insumos; si todos lo incluyen, o la mezcla no permite decidir, queda en Soporte Técnico.
 */
export const resolveTicketCategory = (params: {
  aiRequestedCategory?: TicketCategory | null;
  ticketReason?: TicketReason | null;
  requestedSupply?: SupplyItem | null;
  /** Cobertura del equipo identificado en el chat (undefined/null si no se identificó o no hay datos). */
  equipmentCoverage?: EquipmentCoverage | null;
  hasIdentifiedEquipment?: boolean;
  /** Cobertura de todos los equipos del cliente, para cuando no se identificó el equipo. */
  customerCoverages?: EquipmentCoverage[];
  isUnregisteredCustomer?: boolean;
}): TicketCategory => {
  if (params.ticketReason && TECHNICAL_REASONS.has(params.ticketReason)) {
    return TicketCategory.TECHNICAL_SUPPORT;
  }

  const isSuppliesIntent =
    Boolean(params.requestedSupply) ||
    params.ticketReason === TicketReason.TONER_SUPPLIES ||
    params.aiRequestedCategory === TicketCategory.SUPPLIES;
  if (!isSuppliesIntent) return TicketCategory.TECHNICAL_SUPPORT;

  if (params.isUnregisteredCustomer) return TicketCategory.SUPPLIES;

  const item = params.requestedSupply ?? 'TONER';

  if (params.hasIdentifiedEquipment) {
    // Sin datos de cobertura para el equipo, Soporte Técnico revisa y deriva si corresponde.
    return coverageIncludes(params.equipmentCoverage, item) === false
      ? TicketCategory.SUPPLIES
      : TicketCategory.TECHNICAL_SUPPORT;
  }

  const answers = (params.customerCoverages ?? []).map((coverage) =>
    coverageIncludes(coverage, item),
  );
  // Cliente registrado sin equipos con contrato: compra sus insumos como un TyM.
  if (answers.length === 0 || answers.every((included) => included === false)) {
    return TicketCategory.SUPPLIES;
  }
  return TicketCategory.TECHNICAL_SUPPORT;
};
