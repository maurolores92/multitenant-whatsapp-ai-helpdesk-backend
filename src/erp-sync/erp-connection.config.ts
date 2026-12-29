/**
 * Conexión con HelpCopies ERP: se toma solo de variables de entorno, nunca de la base ni de la pantalla.
 * - ERP_BASE_URL: URL base de la API del ERP (ej. https://api.helpcopies.com/api)
 * - ERP_SYNC_API_KEY: la misma clave que WHATSAPP_AI_SYNC_KEY en el ERP (se envía en `x-api-key`)
 * - ERP_ORDERS_API_KEY: la misma clave que WHATSAPP_AI_ORDERS_KEY en el ERP; solo para crear
 *   órdenes de servicio desde el botón del operador (la de sincronización es de solo lectura)
 */
export interface ErpConnection {
  baseUrl: string | null;
  apiKey: string | null;
  /** Variables que faltan; vacío = conexión configurada. */
  missing: string[];
}

/** Endpoints de integración del ERP (sin usuario, protegidos por la clave). */
export const ERP_SYNC_ENDPOINTS = {
  customers: '/integrations/whatsapp/clients',
  equipments: '/integrations/whatsapp/machines',
  problems: '/integrations/whatsapp/problems',
  /** Estados de cuenta de clientes con deuda (módulo Cobranzas), por empresa: ?company=HC|BK */
  accountStatements: '/integrations/whatsapp/account-statements',
} as const;

/** Alta de órdenes de servicio (botón "Generar orden en ERP"), con su propia clave. */
export const ERP_SERVICE_ORDERS_ENDPOINT =
  '/integrations/whatsapp/service-orders';

export const ERP_API_KEY_HEADER = 'x-api-key';

const clean = (value: string | undefined): string | null =>
  value?.trim() || null;

export const readErpConnection = (
  env: NodeJS.ProcessEnv = process.env,
): ErpConnection => {
  const baseUrl = clean(env.ERP_BASE_URL);
  const apiKey = clean(env.ERP_SYNC_API_KEY);
  return {
    baseUrl,
    apiKey,
    missing: [
      !baseUrl ? 'ERP_BASE_URL' : null,
      !apiKey ? 'ERP_SYNC_API_KEY' : null,
    ].filter((name): name is string => name !== null),
  };
};

/** Conexión para crear órdenes: misma URL que la sincronización, con la clave de órdenes. */
export const readErpOrdersConnection = (
  env: NodeJS.ProcessEnv = process.env,
): ErpConnection => {
  const baseUrl = clean(env.ERP_BASE_URL);
  const apiKey = clean(env.ERP_ORDERS_API_KEY);
  return {
    baseUrl,
    apiKey,
    missing: [
      !baseUrl ? 'ERP_BASE_URL' : null,
      !apiKey ? 'ERP_ORDERS_API_KEY' : null,
    ].filter((name): name is string => name !== null),
  };
};
