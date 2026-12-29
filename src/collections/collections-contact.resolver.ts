import type { PrismaService } from '../prisma/prisma.service';
import { CollectionsContactStatement } from './collections-ai.context';
import {
  loadCollectionStatement,
  normalizeClientCode,
} from './collection-statement.loader';

/**
 * Estado de cuenta del contacto de un chat de Cobranzas. Se identifica por el código de cliente del ERP
 * (el del cliente sincronizado o, en el simulador, el elegido). Sin código, no se informa deuda.
 */
export const resolveCollectionsContact = async (
  prisma: PrismaService,
  tenantId: string,
  contact: { clientCode?: string | null; name: string },
): Promise<CollectionsContactStatement> => {
  const code = normalizeClientCode(contact.clientCode ?? '');
  if (!code) return { kind: 'unidentified' };

  const statement = await loadCollectionStatement(prisma, tenantId, code);
  if (statement) return { kind: 'identified', statement };

  // Sin deuda en la copia: solo se afirma si alguna sincronización terminó bien
  const synced = await prisma.collectionSyncState.count({
    where: { tenantId, lastSuccessAt: { not: null } },
  });
  return synced > 0
    ? { kind: 'no-debt', businessName: contact.name }
    : { kind: 'unavailable' };
};
