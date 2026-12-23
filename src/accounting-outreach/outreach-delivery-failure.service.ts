import { Injectable, Logger } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Meta acepta el envío y recién después avisa por webhook si no se entregó (ej. falta de método de
 * pago). Si el mensaje es de la línea de Contadores, se deja el motivo en "Última ejecución" de
 * Envíos programados. No se deshace el envío: Meta a veces informa la falla de un mensaje que igual
 * llegó, y reenviarlo lo duplicaría.
 */
@Injectable()
export class OutreachDeliveryFailureService {
  private readonly logger = new Logger(OutreachDeliveryFailureService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Devuelve true si el mensaje era de Contadores y se registró el aviso. */
  async reportFailedDelivery(
    tenantId: string,
    whatsappMessageId: string,
    error: string | null,
  ): Promise<boolean> {
    const message = await this.prisma.message.findFirst({
      where: { tenantId, whatsappMessageId },
      select: {
        conversation: {
          select: {
            agentId: true,
            agent: { select: { area: true } },
            customer: { select: { name: true } },
          },
        },
      },
    });
    const conversation = message?.conversation;
    if (
      !conversation?.agentId ||
      conversation.agent?.area !== AgentArea.ACCOUNTING
    )
      return false;

    const name = conversation.customer?.name || 'un cliente';
    const reason = `Meta no entregó el mensaje a ${name}: ${error || 'sin detalle'}`;
    await this.prisma.accountingOutreachConfig.updateMany({
      where: { tenantId, agentId: conversation.agentId },
      data: {
        lastRunAt: new Date(),
        lastRunSummary: `Error: ${reason}`.slice(0, 500),
      },
    });
    this.logger.warn(`[Contadores] ${reason}`);
    return true;
  }
}
