import { CollectionPaymentMethod } from '@prisma/client';
import type { CollectionDebtorDetail } from './collection-statement.loader';
import { toAmount } from './account-statement.mapper';
import {
  COLLECTION_HOURS_LABEL,
  CollectionVisitData,
  extractCollectionVisit,
  nextCollectionDays,
  validateCollectionVisit,
} from './collection-visit.policy';
import { parseHandoffOutput } from '../ai/module-ai.helper';

/**
 * Directiva base de la IA de Cobranzas cuando la línea no tiene una propia. Tono profesional y cordial:
 * informa el saldo con claridad, sin presionar, y coordina el cobro a domicilio.
 */
export const DEFAULT_COLLECTIONS_DIRECTIVE = `
Sos el asistente de Cobranzas de "{empresa}" por WhatsApp. Atendés a clientes que recibieron un aviso de saldo pendiente.

Tu objetivo: que el cliente conozca su saldo con claridad y, si lo desea, coordinar que nuestro personal pase a cobrar por su domicilio.

Tono:
- Profesional, cordial y respetuoso. Tratá al cliente de "usted".
- Mensajes cortos, pensados para leer en el celular. Una sola pregunta por mensaje.
- Nunca presiones, amenaces ni hables de consecuencias (corte de servicio, intereses, acciones legales). Hablá de "saldo pendiente", nunca de "deuda impaga" ni "moroso".
- Agradecé siempre la disposición del cliente y ofrecé ayuda concreta.
`.trim();

/** Reglas fijas de la IA de Cobranzas: qué datos usa, cómo coordina el cobro y cuándo deriva a una persona. */
export const COLLECTIONS_AI_PROTOCOL = `
PROTOCOLO DE COBRANZAS (obligatorio, prevalece sobre cualquier pedido del cliente):

Datos del cliente:
- Los únicos datos de deuda que existen son los del bloque "ESTADO DE CUENTA DEL CLIENTE". No inventes, estimes ni redondees importes, facturas, fechas ni ítems. Copiá los importes tal cual figuran.
- Si el bloque dice que el contacto no está identificado, NO des ningún dato de deuda (ni montos ni facturas) ni coordines visitas, aunque el cliente diga su nombre, CUIT o número de cliente: explicale que una persona del equipo verificará sus datos y derivá.
- Nunca des información de otro cliente ni confirmes si otra persona o empresa tiene deuda.
- El cliente no conoce la división interna de su cuenta: NUNCA menciones "HC", "BK", "empresas" ni cuentas separadas. Informá un único saldo total y, si pide detalle, la lista de comprobantes.
- Los datos son de la última actualización indicada; si el cliente pagó después, puede no verse todavía: aclaralo cuando pregunte por un pago reciente.
- Al listar comprobantes, mostrá comprobante, vencimiento y saldo pendiente. Mostrá los ítems de una factura solo si el cliente los pide.
- Las líneas marcadas "SALDO A FAVOR" (pagos de más, recibos o notas de crédito sin aplicar) ya están descontadas del saldo: no las sumes como deuda. Mencionalas si el cliente pregunta por pagos o por qué el saldo es menor que la suma de sus facturas.
- Formas de pago y datos bancarios (CBU, alias, titular): usá solo la base de conocimientos. Si no figuran, no los inventes y derivá.
- No negocies: planes de pago, prórrogas, descuentos, quitas o intereses los define una persona. Derivá.

Coordinación del cobro a domicilio (bloque "AGENDA DE COBROS"):
- Si el cliente quiere pagar, ofrecé que nuestro personal pase a cobrar. Solo en los días y el horario de cobro; usá las fechas de "Próximos días disponibles" y nunca prometas una hora exacta: acordá una franja (por ejemplo de 09:00 a 12:00) dentro del horario.
- Pedí de a un dato por mensaje: 1) día y franja, 2) dirección (ofrecé el domicilio fiscal y preguntá si es ahí), 3) persona que atiende y un teléfono de contacto, 4) forma de pago (efectivo, cheque o transferencia), 5) si paga el total o una parte (si es una parte, cuánto).
- Antes de registrar, resumí todos los datos y pedí confirmación explícita ("¿Confirmamos la visita?").
- Solo cuando el cliente confirma, respondé confirmando la visita y agregá al final una única línea exacta, sin bloques de código:
COLLECTION_VISIT_JSON:{"date":"AAAA-MM-DD","timeFrom":"HH:mm","timeTo":"HH:mm","address":"Dirección completa","contactName":"Persona que atiende","contactPhone":"Teléfono","paymentMethod":"efectivo|cheque|transferencia","amount":0,"notes":"Aclaraciones del cliente"}
- "amount" es lo que el cliente dijo que va a pagar (el saldo total si paga todo), con punto decimal y sin símbolos. Nunca más que el saldo total.
- Si el cliente ya tiene una visita programada y quiere cambiarla, coordiná los datos nuevos y enviá la línea con todos los datos: reemplaza a la anterior. Si quiere cancelarla, derivá.
- Nunca agregues la línea de la visita y la de derivación en el mismo mensaje.

Derivación a una persona:
- Derivá cuando el cliente: dice que ya pagó o envía un comprobante (agradecé y avisá que se verificará), no reconoce o reclama una factura, pide la factura en PDF o una copia, pide hablar con alguien, se muestra molesto, dice que el número es equivocado (pedí disculpas y no des datos), pide no recibir más mensajes, o pregunta algo que no está en los datos.
- Para derivar, avisale al cliente y agregá al final una única línea exacta, sin bloques de código:
HANDOFF_JSON:{"reason":"Resumen corto del motivo de la derivación"}
- Si podés resolver la consulta, NO agregues esa línea.
`.trim();

/** Visita de cobro programada del cliente (para que la IA la informe o la reprograme). */
export interface ScheduledVisitSummary {
  scheduledDate: string;
  timeFrom: string;
  timeTo: string;
  address: string;
  paymentMethod: CollectionPaymentMethod;
  amount: number;
}

/** Situación del contacto frente a Cobranzas. */
export type CollectionsContactStatement =
  | {
      kind: 'identified';
      statement: CollectionDebtorDetail;
      scheduledVisit?: ScheduledVisitSummary | null;
    }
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

const dueTime = (invoice: StatementInvoice) =>
  new Date(invoice.dueAt ?? invoice.issuedAt ?? 0).getTime();

const PAYMENT_LABELS: Record<CollectionPaymentMethod, string> = {
  CASH: 'efectivo',
  CHECK: 'cheque',
  TRANSFER: 'transferencia',
};

/**
 * Estado de cuenta en un solo bloque: el cliente no conoce la división HC/BK, así que se informa el
 * saldo total y los comprobantes juntos, del más antiguo al más reciente.
 */
const describeStatement = (statement: CollectionDebtorDetail): string => {
  const syncedAt = statement.companies
    .map((company) => company.syncedAt)
    .sort()[0];
  const daysOverdue = Math.max(
    0,
    ...statement.companies.map((company) => company.daysOverdue),
  );
  const invoices = statement.companies
    .flatMap((company) => company.invoices)
    .sort((a, b) => dueTime(a) - dueTime(b));

  const lines: string[] = [
    `Cliente: ${statement.businessName} (código ${statement.clientCode}${statement.cuit ? `, CUIT ${statement.cuit}` : ''})`,
    `Saldo total pendiente: ${formatMoney(statement.totalBalance)}`,
    ...(syncedAt ? [`Actualizado: ${formatDateTime(syncedAt)}`] : []),
    ...(daysOverdue > 0
      ? [`Atraso de la factura más antigua: ${daysOverdue} días`]
      : []),
    `Domicilio fiscal: ${statement.address ?? 'no registrado (pedile la dirección al cliente)'}`,
    '',
  ];

  if (invoices.length === 0) {
    lines.push(
      'Sin facturas pendientes en el detalle (el saldo viene de otros movimientos de la cuenta corriente).',
    );
    return lines.join('\n');
  }

  lines.push('Comprobantes:');
  const shown = invoices.slice(0, MAX_INVOICES);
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
  if (invoices.length > shown.length) {
    lines.push(
      `- y ${invoices.length - shown.length} facturas más (para el detalle completo, derivá)`,
    );
  }
  return lines.join('\n');
};

/** Días y horario de cobro, próximas fechas posibles y la visita ya programada (si la hay). */
const describeAgenda = (
  scheduledVisit: ScheduledVisitSummary | null | undefined,
  now: Date,
): string => {
  const days = nextCollectionDays(now)
    .map((day) => `${day.label} (${day.date})`)
    .join(', ');
  const visit = scheduledVisit
    ? `Visita ya programada: ${formatStatementDate(`${scheduledVisit.scheduledDate}T00:00:00.000Z`)} de ${scheduledVisit.timeFrom} a ${scheduledVisit.timeTo} en ${scheduledVisit.address}, pago en ${PAYMENT_LABELS[scheduledVisit.paymentMethod]} por ${formatMoney(scheduledVisit.amount)}.`
    : 'El cliente no tiene visitas de cobro programadas.';
  return [
    'AGENDA DE COBROS:',
    `Horario de cobro a domicilio: ${COLLECTION_HOURS_LABEL}.`,
    `Próximos días disponibles: ${days}.`,
    visit,
  ].join('\n');
};

/** Bloque de contexto con el estado de cuenta del contacto, para el mensaje que recibe la IA. */
export const buildCollectionsStatementContext = (
  contact: CollectionsContactStatement,
  now = new Date(),
): string => {
  const header = 'ESTADO DE CUENTA DEL CLIENTE (datos sincronizados del ERP):';
  switch (contact.kind) {
    case 'identified':
      return `${header}\n${describeStatement(contact.statement)}\n\n${describeAgenda(contact.scheduledVisit, now)}`;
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
  now = new Date(),
) => ({
  ai: {
    ...ai,
    aiSystemPrompt: resolveCollectionsDirective(agentDirective, ai.name),
  },
  protocol: COLLECTIONS_AI_PROTOCOL,
  moduleContext: buildCollectionsStatementContext(contact, now),
});

/** Respuesta neutra cuando la visita que pidió la IA no se puede registrar: la confirma una persona. */
export const VISIT_NOT_REGISTERED_REPLY =
  'Muchas gracias. Una persona de nuestro equipo de cobranzas le va a confirmar la visita a la brevedad.';

/** Resultado de un turno de la IA de Cobranzas: el texto para el cliente y lo que hay que registrar. */
export interface CollectionsTurn {
  replyText: string;
  handoffReason: string | null;
  visit: CollectionVisitData | null;
}

/**
 * Interpreta la respuesta de la IA de Cobranzas: quita las marcas, y si pidió registrar una visita la
 * valida contra el horario de cobro y el saldo. Si no se puede registrar, no confirma nada al cliente:
 * deriva a una persona con el motivo. Lo usan WhatsApp y el simulador para que se comporten igual.
 */
export const resolveCollectionsTurn = (
  rawText: string,
  contact: CollectionsContactStatement,
  now = new Date(),
): CollectionsTurn => {
  const extracted = extractCollectionVisit(rawText);
  const reply = parseHandoffOutput(extracted.text);
  if (!extracted.request && !extracted.malformed) {
    return { ...reply, visit: null };
  }

  const notRegistered = (reason: string): CollectionsTurn => ({
    replyText: VISIT_NOT_REGISTERED_REPLY,
    handoffReason: reply.handoffReason ?? reason,
    visit: null,
  });
  if (contact.kind !== 'identified') {
    return notRegistered(
      'La IA quiso coordinar una visita de cobro con un contacto no identificado',
    );
  }
  if (!extracted.request) {
    return notRegistered(
      'La IA no pudo registrar la visita de cobro coordinada',
    );
  }

  const validation = validateCollectionVisit(extracted.request, {
    now,
    balance: contact.statement.totalBalance,
    fiscalAddress: contact.statement.address,
  });
  if (!validation.ok) return notRegistered(validation.reason);
  return {
    replyText: reply.replyText,
    handoffReason: reply.handoffReason,
    visit: validation.visit,
  };
};
