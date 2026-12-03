import { AgentArea } from '@prisma/client';

/**
 * Herramientas propias de Soporte Técnico: búsqueda de equipos y clientes (codClient),
 * catálogo de problemas del ERP y creación/actualización de tickets.
 * Otros módulos (ej. Contadores) NO las usan: su IA solo responde con su entrenamiento
 * y, si hace falta, deriva el chat a una persona.
 * Sin área (registros previos a los módulos) se considera Soporte Técnico.
 */
export const usesTechnicalSupportTools = (area?: AgentArea | null): boolean =>
  !area || area === AgentArea.TECHNICAL_SERVICE;
