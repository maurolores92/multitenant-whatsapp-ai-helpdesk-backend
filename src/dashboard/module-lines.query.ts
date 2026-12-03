import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Estado de las líneas de WhatsApp de un módulo (conexión e IA). Sin tokens ni configuración sensible. */
export const loadModuleLines = (
  prisma: PrismaService,
  tenantId: string,
  area: AgentArea,
) =>
  prisma.whatsAppAgent.findMany({
    where: { tenantId, area },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      name: true,
      whatsappPhone: true,
      whatsappStatus: true,
      isActive: true,
      aiEnabled: true,
    },
  });
