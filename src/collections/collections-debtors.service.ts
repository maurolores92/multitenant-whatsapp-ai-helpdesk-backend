import { Injectable } from '@nestjs/common';

/** Un cliente del ERP con deuda (se completa al sincronizar los estados de cuenta). */
export interface CollectionDebtor {
  customerId: string;
  /** ID del cliente en el ERP de HelpCopies */
  erpCustomerId: string | null;
  businessName: string;
  overdueAmount: number;
  totalBalance: number;
  /** Días desde el comprobante vencido más antiguo */
  daysOverdue: number;
  lastContactAt: string | null;
}

export interface CollectionDebtorsList {
  items: CollectionDebtor[];
  total: number;
  /** Última sincronización de estados de cuenta (null: todavía no se sincronizó) */
  syncedAt: string | null;
}

/**
 * Clientes con deuda del módulo Cobranzas. Son los mismos clientes del ERP que ya se sincronizan;
 * el saldo de cada uno llega con la sincronización de estados de cuenta, que todavía no está conectada
 * (falta el endpoint del ERP). Hasta entonces el listado está vacío.
 */
@Injectable()
export class CollectionsDebtorsService {
  list(tenantId: string): Promise<CollectionDebtorsList> {
    void tenantId;
    return Promise.resolve({ items: [], total: 0, syncedAt: null });
  }
}
