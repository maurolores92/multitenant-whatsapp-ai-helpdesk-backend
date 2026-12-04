import { AgentArea } from '@prisma/client';
import { buildAgentAreaFilter } from '../auth/area-access.helper';

/** Solo tickets de las líneas de WhatsApp de Soporte Técnico (o históricos sin línea). */
export const TECHNICAL_TICKETS_FILTER = buildAgentAreaFilter([
  AgentArea.TECHNICAL_SERVICE,
]);
