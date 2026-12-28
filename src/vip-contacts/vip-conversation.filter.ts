import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Teléfonos de los Clientes VIP activos de la empresa (a ellos nunca les responde la IA). */
export const loadActiveVipPhones = async (
  prisma: PrismaService,
  tenantId: string,
): Promise<Set<string>> => {
  const vips = await prisma.vipContact.findMany({
    where: { tenantId, isActive: true },
    select: { phone: true },
  });
  return new Set(vips.map((vip) => vip.phone));
};

/**
 * Filtro de conversaciones sin Clientes VIP activos. Las estadísticas los dejan afuera: les responde siempre una
 * persona y charlan a diario, así que deformarían los tiempos, la demanda y lo que resolvió la IA.
 */
export const buildNonVipConversationFilter = (
  vipPhones: Set<string>,
): Prisma.ConversationWhereInput =>
  vipPhones.size > 0
    ? { NOT: { customer: { phone: { in: [...vipPhones] } } } }
    : {};

/** Atajo: carga los VIP activos y arma el filtro. */
export const loadNonVipConversationFilter = async (
  prisma: PrismaService,
  tenantId: string,
): Promise<Prisma.ConversationWhereInput> =>
  buildNonVipConversationFilter(await loadActiveVipPhones(prisma, tenantId));
