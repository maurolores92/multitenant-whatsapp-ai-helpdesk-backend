import { Prisma } from '@prisma/client';

/**
 * Cliente no registrado ("TyM"): contacto de WhatsApp sin código del ERP.
 * Lo obligatorio es nombre o empresa; el teléfono sale del chat y el resto es opcional.
 */
export interface UnregisteredCustomerData {
  contactName?: string;
  companyName?: string;
  address?: string;
  locality?: string;
  cuit?: string;
  email?: string;
}

/** Nombre que se asigna al contacto cuando WhatsApp no informa uno (ver InboundCustomerResolver). */
const GENERIC_CONTACT_NAME_PREFIX = 'Cliente WhatsApp';

const FIELD_MAX_LENGTH: Record<keyof UnregisteredCustomerData, number> = {
  contactName: 150,
  companyName: 150,
  address: 200,
  locality: 100,
  cuit: 20,
  email: 150,
};

const EMPTY_VALUES = new Set([
  '',
  'null',
  'n/a',
  'na',
  'no',
  '-',
  '—',
  'sin dato',
  'no informado',
]);

const cleanText = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().replace(/\s+/g, ' ');
  if (EMPTY_VALUES.has(text.toLowerCase())) return undefined;

  return text.slice(0, maxLength);
};

/** Limpia los datos que la IA devolvió en `unregisteredCustomer`. Null si no trajo ninguno. */
export const parseUnregisteredCustomerData = (
  raw: unknown,
): UnregisteredCustomerData | null => {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;

  const data: UnregisteredCustomerData = {};
  for (const field of Object.keys(
    FIELD_MAX_LENGTH,
  ) as (keyof UnregisteredCustomerData)[]) {
    const value = cleanText(source[field], FIELD_MAX_LENGTH[field]);
    if (value) data[field] = value;
  }
  if (data.email && !data.email.includes('@')) delete data.email;

  return Object.keys(data).length > 0 ? data : null;
};

/** Marca/modelo de equipo que informó el cliente (texto libre, sin equipo identificado). */
export const parseReportedEquipment = (raw: unknown): string | null =>
  cleanText(raw, 200) ?? null;

/**
 * Datos a guardar en el contacto. Nunca modifica un cliente del ERP (con código externo)
 * ni borra datos: solo completa o actualiza lo que el cliente informó.
 */
export const buildUnregisteredCustomerUpdate = (
  customer: { name: string; externalCode: string | null },
  data: UnregisteredCustomerData | null,
): Prisma.CustomerUpdateInput | null => {
  if (!data || customer.externalCode) return null;

  const hasGenericName = customer.name.startsWith(GENERIC_CONTACT_NAME_PREFIX);
  const name =
    data.contactName ?? (hasGenericName ? data.companyName : undefined);

  const update: Prisma.CustomerUpdateInput = {
    ...(name ? { name } : {}),
    ...(data.companyName ? { companyName: data.companyName } : {}),
    ...(data.address ? { address: data.address } : {}),
    ...(data.locality ? { locality: data.locality } : {}),
    ...(data.cuit ? { cuit: data.cuit } : {}),
    ...(data.email ? { email: data.email } : {}),
  };

  return Object.keys(update).length > 0 ? update : null;
};
