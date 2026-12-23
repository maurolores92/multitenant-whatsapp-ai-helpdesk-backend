/**
 * Páginas por mes que se toman como razonables para un equipo. Un salto mayor (por mes transcurrido)
 * suele ser un número mal escrito o algo que no es el contador.
 */
export const MAX_MONTHLY_PAGES = 100_000;

/** Palabras o símbolos de un pago: "te pagué 15000", "$ 25.000", "transferí 8000 pesos" */
const MONEY_HINT =
  /\$|(?<!\p{L})(pesos?|pagu[eé]|pag[oó]|transfer[ií]|transferencia|importe|factura|monto|abon[eéoó])(?!\p{L})/iu;

export interface PreviousCounters {
  /** Contadores confirmados del último mes que los tiene */
  values: number[];
  /** Meses entre ese mes y el actual (1 = el mes anterior) */
  monthsAgo: number;
}

export interface CounterReview {
  needsReview: boolean;
  reason?: string;
}

const OK: CounterReview = { needsReview: false };

/**
 * Decide si los contadores que mandó el cliente se aceptan solos o quedan para que un operador los revise.
 * Con varias máquinas, cada número se compara con el contador anterior más cercano por debajo.
 */
export const reviewCounterValues = (params: {
  values: number[];
  text?: string;
  previous?: PreviousCounters | null;
}): CounterReview => {
  const { values, text, previous } = params;
  if (text && MONEY_HINT.test(text)) {
    return {
      needsReview: true,
      reason: 'El mensaje parece hablar de un pago, no de un contador',
    };
  }
  if (!previous || previous.values.length === 0) return OK;

  const maxIncrease = MAX_MONTHLY_PAGES * Math.max(1, previous.monthsAgo);
  for (const value of values) {
    const lowerOrEqual = previous.values.filter((p) => p <= value);
    if (lowerOrEqual.length === 0) {
      return {
        needsReview: true,
        reason: 'Es menor que el contador anterior',
      };
    }
    const increase = value - Math.max(...lowerOrEqual);
    if (increase > maxIncrease) {
      return {
        needsReview: true,
        reason: 'Es mucho mayor que el contador anterior',
      };
    }
  }
  return OK;
};
