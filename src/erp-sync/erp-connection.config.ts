/**
 * Conexión con HelpCopies ERP: se toma solo de variables de entorno, nunca de la base ni de la pantalla.
 * - ERP_BASE_URL: URL base de la API del ERP (ej. https://api.helpcopies.com/api)
 * - ERP_SYNC_API_KEY: la misma clave que WHATSAPP_AI_SYNC_KEY en el ERP (se envía en `x-api-key`)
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
} as const;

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
