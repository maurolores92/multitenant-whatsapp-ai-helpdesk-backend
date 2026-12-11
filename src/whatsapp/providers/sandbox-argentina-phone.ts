/**
 * PARCHE TEMPORAL (grabación de videos para App Review de Meta). Quitar después de grabar.
 *
 * El número de prueba de Meta solo escribe a su "lista permitida", y Meta guarda los celulares de
 * Buenos Aires ahí con el formato viejo (54 11 15 XXXX-XXXX). WhatsApp nos entrega el wa_id como
 * 549 11 XXXX-XXXX, así que Meta lo rechaza con el error 131030. Con números reales no hay lista
 * permitida y este parche nunca se activa.
 */
export const SANDBOX_NOT_ALLOWED_ERROR_CODE = 131030;

const BUENOS_AIRES_MOBILE = /^54911(\d{8})$/;

/** Convierte 54911XXXXXXXX al formato de la lista permitida (541115XXXXXXXX); null si no aplica. */
export const toSandboxAllowedListPhone = (phone: string): string | null => {
  const match = BUENOS_AIRES_MOBILE.exec(phone);
  return match ? `541115${match[1]}` : null;
};
