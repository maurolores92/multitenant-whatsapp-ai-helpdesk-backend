import { PrismaService } from '../prisma/prisma.service';
import { findEquipmentAndClientByCode } from './ai-prompt.helper';

export interface EscalationTarget {
  equipmentId?: string;
  customerId?: string;
}

/**
 * Equipo y cliente del ticket según lo que confirmó la IA en `equipmentId` (UUID o código del equipo). Sin
 * confirmación, o si el código es ambiguo, el ticket queda a nombre del contacto y sin equipo.
 */
export const resolveEscalationTarget = async (
  prisma: PrismaService,
  tenantId: string,
  confirmedEquipment: unknown,
): Promise<EscalationTarget> => {
  const code =
    typeof confirmedEquipment === 'string' ||
    typeof confirmedEquipment === 'number'
      ? String(confirmedEquipment).trim()
      : '';
  if (!code || code.toLowerCase() === 'null') return {};

  const equipment = await prisma.equipment.findFirst({
    where: { id: code, tenantId },
    select: { id: true, customerId: true },
  });
  if (equipment) {
    return { equipmentId: equipment.id, customerId: equipment.customerId };
  }

  const { matches } = await findEquipmentAndClientByCode(
    prisma,
    tenantId,
    code,
  );
  if (matches.length !== 1) return {};

  return {
    equipmentId: matches[0].equipmentId,
    customerId: matches[0].customer?.customerId,
  };
};
