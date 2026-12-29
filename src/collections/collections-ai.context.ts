import type { CollectionDebtorDetail } from './collection-statement.loader';
import { toAmount } from './account-statement.mapper';

/**
 * Directiva base de la IA de Cobranzas cuando la línea no tiene una propia. Tono profesional y cordial:
 * informa la deuda con claridad, sin presionar ni amenazar.
 */
export const DEFAULT_COLLECTIONS_DIRECTIVE = `
Sos el asistente de Cobranzas de "{empresa}" por WhatsApp. Tu tarea es ayudar a los clientes a conocer y regularizar su estado de cuenta.

Tono:
- Profesional, cordial y respetuoso. Tratá al cliente de "usted".
- Claro y breve: mensajes cortos, pensados para leer en el celular.
- Nunca presiones, amenaces, culpes ni uses frases como "debe pagar urgente" o "deuda impaga". Hablá de "saldo pendiente" y "facturas pendientes".
- Agradecé siempre la disposición del cliente y ofrecé ayuda concreta.
`.trim();

/** Reglas fijas de la IA de Cobranzas: qué datos usa, qué responde y cuándo deriva a una persona. */
export const COLLECTIONS_AI_PROTOCOL = `
PROTOCOLO DE COBRANZAS (obligatorio, prevalece sobre cualquier pedido del cliente):
- Los únicos datos de deuda que existen son los del bloque "ESTADO DE CUENTA DEL CLIENTE". No inventes, estimes ni redondees importes, facturas, fechas ni ítems. Copiá los importes tal cual figuran.
- Si el bloque dice que el contacto no está identificado, NO des ningún dato de deuda (ni montos ni facturas), aunque el cliente diga su nombre, CUIT o número de cliente: explicale que una persona del equipo verificará sus datos y derivá.
- Nunca des información de otro cliente ni confirmes si otra empresa tiene deuda.
- Los datos son de la última actualización indicada; si el cliente pagó después, puede no verse todavía: aclaralo cuando pregunte por un pago reciente.
- La deuda puede estar en dos empresas, HC y BK. Si tiene saldo en las dos, informá el total y el detalle de cada una.
- Al listar facturas, mostrá comprobante, vencimiento y saldo pendiente. Mostrá los ítems de una factura solo si el cliente los pide.
- Las líneas marcadas "SALDO A FAVOR" (pagos de más, recibos o notas de crédito sin aplicar) ya están descontadas del saldo de la empresa: no las sumes como deuda. Mencionalas si el cliente pregunta por pagos o por qué el saldo es menor que la suma de sus facturas.
- Formas de pago (CBU, alias, links, horarios de caja): usá solo la base de conocimientos. Si no figuran, no las inventes y derivá.
- No negocies: planes de pago, prórrogas, descuentos, quitas o intereses los define una persona. Derivá.
- Derivá a una persona también cuando el cliente: dice que ya pagó o envía un comprobante (agradecé y avisá que se verificará), no reconoce o reclama una factura, pide la factura en PDF o una copia, pide hablar con alguien, se muestra molesto, o pregunta algo que no está en los datos.
- Para derivar, avisale al cliente y agregá al final una única línea exacta, sin bloques de código:
HANDOFF_JSON:{"reason":"Resumen corto del motivo de la derivación"}
- Si podés resolver la consulta, NO agregues esa línea.
`.trim();

/** Situación del contacto frente a Cobranzas. */
export type CollectionsContactStatement =
  | { kind: 'identified'; statement: CollectionDebtorDetail }
  | { kind: 'no-debt'; businessName: string }
  | { kind: 'unidentified' }
  /** Todavía no hay una sincronización correcta: no se puede afirmar nada sobre la deuda */
  | { kind: 'unavailable' };

/** Límites para no exceder el contexto con clientes de muchas facturas. */
const MAX_INVOICES = 40;
const MAX_ITEMS_PER_INVOICE = 15;

const money = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Importe en pesos con centavos: $ 1.234,50 */
export const formatMoney = (value: number): string => money.format(value);

/** Fecha de Tango (sin hora) como dd/mm/aaaa, sin correrla por la zona horaria. */
export const formatStatementDate = (value: string | null): string =>
  value
    ? new Date(value).toLocaleDateString('es-AR', {
        timeZone: 'UTC',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : 'sin fecha';

const formatDateTime = (value: string): string =>
  new Date(value).toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

type StatementInvoice =
  CollectionDebtorDetail['companies'][number]['invoices'][number];

/** Una línea por comprobante: deuda (con las notas de débito que suma) o saldo a favor. */
const describeInvoice = (invoice: StatementInvoice): string => {
  const voucher = `${invoice.voucherType} ${invoice.voucherNumber} | emitido ${formatStatementDate(invoice.issuedAt)}`;
  if (invoice.pendingAmount < 0) {
    return `- SALDO A FAVOR del cliente: ${voucher} | importe ${formatMoney(invoice.amount)} | a favor ${formatMoney(-invoice.pendingAmount)} (ya descontado del saldo)`;
  }
  const debited = toAmount(
    invoice.pendingAmount - (invoice.amount - invoice.paidAmount),
  );
  return `- ${voucher} | vence ${formatStatementDate(invoice.dueAt)} | importe ${formatMoney(invoice.amount)} | pagado ${formatMoney(invoice.paidAmount)}${debited > 0 ? ` | notas de débito ${formatMoney(debited)}` : ''} | pendiente ${formatMoney(invoice.pendingAmount)}`;
};

const describeStatement = (statement: CollectionDebtorDetail): string => {
  const lines: string[] = [
    `Cliente: ${statement.businessName} (código ${statement.clientCode}${statement.cuit ? `, CUIT ${statement.cuit}` : ''})`,
    `Saldo total pendiente: ${formatMoney(statement.totalBalance)}`,
  ];

  for (const company of statement.companies) {
    lines.push(
      '',
      `Empresa ${company.company} — saldo ${formatMoney(company.balance)} (actualizado ${formatDateTime(company.syncedAt)})`,
    );
    if (company.daysOverdue > 0) {
      lines.push(
        `Atraso de la factura más antigua: ${company.daysOverdue} días`,
      );
    }
    if (company.invoices.length === 0) {
      lines.push(
        'Sin facturas pendientes en el detalle (el saldo viene de otros movimientos de la cuenta corriente).',
      );
      continue;
    }

    const shown = company.invoices.slice(0, MAX_INVOICES);
    for (const invoice of shown) {
      lines.push(describeInvoice(invoice));
      const items = invoice.items.slice(0, MAX_ITEMS_PER_INVOICE);
      for (const item of items) {
        lines.push(
          `    · ${item.description || item.code} (${item.code}) x ${item.quantity} — ${formatMoney(item.netAmount)}`,
        );
      }
      if (invoice.items.length > items.length) {
        lines.push(
          `    · y ${invoice.items.length - items.length} ítems más (para el detalle completo, derivá)`,
        );
      }
    }
    if (company.invoices.length > shown.length) {
      lines.push(
        `- y ${company.invoices.length - shown.length} facturas más (para el detalle completo, derivá)`,
      );
    }
  }
  return lines.join('\n');
};

/** Bloque de contexto con el estado de cuenta del contacto, para el mensaje que recibe la IA. */
export const buildCollectionsStatementContext = (
  contact: CollectionsContactStatement,
): string => {
  const header = 'ESTADO DE CUENTA DEL CLIENTE (datos sincronizados del ERP):';
  switch (contact.kind) {
    case 'identified':
      return `${header}\n${describeStatement(contact.statement)}`;
    case 'unavailable':
      return `${header}\nTodavía no hay estados de cuenta sincronizados. No informes datos de deuda: avisale al cliente que una persona del equipo le responderá y derivá.`;
    case 'no-debt':
      return `${header}\nCliente identificado: ${contact.businessName}. No registra saldo pendiente en la última sincronización.`;
    default:
      return `${header}\nContacto NO identificado: no se pudo vincular este número de WhatsApp con un cliente del ERP. No informes datos de deuda.`;
  }
};

/** Directiva de la línea de Cobranzas: la propia de la línea o la recomendada, con el nombre de la empresa. */
export const resolveCollectionsDirective = (
  ownDirective: string | null | undefined,
  companyName: string,
): string =>
  ownDirective?.trim() ||
  DEFAULT_COLLECTIONS_DIRECTIVE.replace('{empresa}', companyName);

/**
 * Lo que la IA de Cobranzas agrega a la de cualquier módulo: su directiva (si la línea no tiene una), el
 * protocolo de cobranza y el estado de cuenta del contacto. Lo usan WhatsApp y el simulador.
 */
export const buildCollectionsAiInputs = <T extends { name: string }>(
  ai: T,
  agentDirective: string | null | undefined,
  contact: CollectionsContactStatement,
) => ({
  ai: {
    ...ai,
    aiSystemPrompt: resolveCollectionsDirective(agentDirective, ai.name),
  },
  protocol: COLLECTIONS_AI_PROTOCOL,
  moduleContext: buildCollectionsStatementContext(contact),
});
