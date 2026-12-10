import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountingOptOutOrigin, AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';

export interface SetOptOutParams {
  tenantId: string;
  clientId: string;
  optedOut: boolean;
  origin: AccountingOptOutOrigin;
  /** Operador que la registró (vacío si la pidió el cliente por WhatsApp) */
  userId?: string;
}

/**
 * Bajas de Clientes Contadores: quien pidió la baja no recibe ningún mensaje programado.
 * Es distinto de "Inactivo" (pausa decidida por la empresa): la baja la pide el cliente,
 * como exige la política de WhatsApp, y queda registrada con su fecha y origen.
 */
@Injectable()
export class AccountingClientOptOutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async setOptOut(params: SetOptOutParams) {
    const { tenantId, clientId, optedOut, origin, userId } = params;
    const existing = await this.prisma.accountingClient.findFirst({
      where: { id: clientId, tenantId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Cliente no encontrado');

    const client = await this.prisma.accountingClient.update({
      where: { id: clientId },
      data: optedOut
        ? { optedOutAt: new Date(), optOutOrigin: origin }
        : { optedOutAt: null, optOutOrigin: null },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: optedOut
        ? 'ACCOUNTING_CLIENT_OPTED_OUT'
        : 'ACCOUNTING_CLIENT_OPTED_IN',
      entity: 'AccountingClient',
      entityId: clientId,
      payload: { origin },
    });

    if (origin === AccountingOptOutOrigin.WHATSAPP) {
      await this.notifyModuleUsers(tenantId, client.name, optedOut);
    }
    return client;
  }

  /** Avisa a los usuarios de Contadores cuando el cliente cambió su suscripción por WhatsApp. */
  private notifyModuleUsers(
    tenantId: string,
    clientName: string,
    optedOut: boolean,
  ) {
    return this.notificationsService.notify({
      tenantId,
      area: AgentArea.ACCOUNTING,
      type: optedOut
        ? 'accounting.client_opted_out'
        : 'accounting.client_opted_in',
      title: optedOut
        ? `${clientName} pidió la baja`
        : `${clientName} volvió a darse de alta`,
      body: optedOut
        ? 'Respondió BAJA: no recibirá más recordatorios por WhatsApp.'
        : 'Respondió ALTA: vuelve a recibir los recordatorios.',
      link: '/accounting-clients',
    });
  }
}
