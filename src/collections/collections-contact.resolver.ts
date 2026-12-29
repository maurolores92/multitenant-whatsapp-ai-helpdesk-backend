import { CollectionVisitStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { toAmount } from './account-statement.mapper';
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
  if (statement) {
    const visit = await prisma.collectionVisit.findFirst({
      where: {
        tenantId,
        clientCode: code,
        status: CollectionVisitStatus.SCHEDULED,
      },
      orderBy: { scheduledDate: 'asc' },
    });
    return {
      kind: 'identified',
      statement,
      scheduledVisit: visit && {
        scheduledDate: visit.scheduledDate.toISOString().slice(0, 10),
        timeFrom: visit.timeFrom,
        timeTo: visit.timeTo,
        address: visit.address,
        paymentMethod: visit.paymentMethod,
        amount: toAmount(Number(visit.amount)),
      },
    };
  }

  // Sin deuda en la copia: solo se afirma si alguna sincronización terminó bien
  const synced = await prisma.collectionSyncState.count({
    where: { tenantId, lastSuccessAt: { not: null } },
  });
  return synced > 0
    ? { kind: 'no-debt', businessName: contact.name }
    : { kind: 'unavailable' };
};
