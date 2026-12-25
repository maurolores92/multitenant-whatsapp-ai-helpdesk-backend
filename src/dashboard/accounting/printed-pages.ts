export interface PagesReadingRow {
  clientId: string;
  cycleMonth: string;
  value: number;
  createdAt: Date;
}

export interface PagesMonth {
  month: string;
  /** Páginas impresas en el mes: contador del mes menos el del mes anterior, sumado por cliente */
  pages: number;
  /** Clientes con contador en los dos meses (los únicos que se pueden calcular) */
  clients: number;
}

export interface ClientPages {
  clientId: string;
  pages: number;
  /** Páginas del mes anterior (null si no se pueden calcular) */
  previousPages: number | null;
}

export interface PrintedPagesSummary {
  months: PagesMonth[];
  /** Clientes que más imprimieron en el último mes */
  top: ClientPages[];
  /** Clientes cuyo contador bajó respecto del mes anterior (cambio de equipo o error de carga): no se suman */
  decreased: number;
}

/** Último contador de cada cliente en cada mes: "cliente|aaaa-mm" -> valor */
const latestByClientMonth = (rows: PagesReadingRow[]) => {
  const latest = new Map<string, PagesReadingRow>();
  for (const row of rows) {
    const key = `${row.clientId}|${row.cycleMonth}`;
    const known = latest.get(key);
    if (!known || row.createdAt > known.createdAt) latest.set(key, row);
  }
  return new Map([...latest].map(([key, row]) => [key, row.value]));
};

/**
 * Páginas impresas por mes a partir de los contadores confirmados.
 * `months` va de más viejo a más nuevo e incluye al principio un mes extra que solo sirve de base.
 */
export const buildPrintedPages = (
  rows: PagesReadingRow[],
  months: string[],
  topSize = 5,
): PrintedPagesSummary => {
  const latest = latestByClientMonth(rows);
  const clientIds = [...new Set(rows.map((row) => row.clientId))];

  const pagesOf = (clientId: string, index: number): number | null => {
    const current = latest.get(`${clientId}|${months[index]}`);
    const previous = latest.get(`${clientId}|${months[index - 1]}`);
    if (current === undefined || previous === undefined) return null;
    return current - previous;
  };

  const summary = months.slice(1).map((month, offset) => {
    const index = offset + 1;
    let pages = 0;
    let clients = 0;
    let decreased = 0;
    for (const clientId of clientIds) {
      const value = pagesOf(clientId, index);
      if (value === null) continue;
      if (value < 0) {
        decreased += 1;
        continue;
      }
      pages += value;
      clients += 1;
    }
    return { month, pages, clients, decreased };
  });

  const lastIndex = months.length - 1;
  const top = clientIds
    .map((clientId) => {
      const previous = lastIndex >= 2 ? pagesOf(clientId, lastIndex - 1) : null;
      return {
        clientId,
        pages: pagesOf(clientId, lastIndex),
        previousPages: previous !== null && previous >= 0 ? previous : null,
      };
    })
    .filter(
      (item): item is ClientPages => item.pages !== null && item.pages > 0,
    )
    .sort((a, b) => b.pages - a.pages)
    .slice(0, topSize);

  return {
    months: summary.map(({ month, pages, clients }) => ({
      month,
      pages,
      clients,
    })),
    top,
    decreased: summary.at(-1)?.decreased ?? 0,
  };
};
