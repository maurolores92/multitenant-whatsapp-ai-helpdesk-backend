import { Injectable } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { resolveRecordArea } from '../auth/area-access.helper';
import { EventsGateway } from './events.gateway';
import {
  CreateNotificationParams,
  NotificationsService,
} from './notifications.service';

/**
 * Publica eventos en tiempo real y avisos de una conversación solo al módulo (área)
 * de la línea de WhatsApp que la atiende. Evita que, por ejemplo, Contadores
 * reciba chats o tickets de Soporte Técnico.
 */
@Injectable()
export class ConversationEventsPublisher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventsGateway: EventsGateway,
    private readonly notificationsService: NotificationsService,
  ) {}

  async resolveConversationArea(conversationId: string): Promise<AgentArea> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { agent: { select: { area: true } } },
    });

    return resolveRecordArea(conversation?.agent?.area);
  }

  /** Emite un evento WebSocket a los usuarios del módulo de la conversación. */
  async emit(
    tenantId: string,
    conversationId: string,
    event: string,
    payload: any,
  ) {
    const area = await this.resolveConversationArea(conversationId);
    this.eventsGateway.emitToArea(tenantId, area, event, payload);
  }

  /**
   * Crea un aviso vinculado a la conversación. Si va dirigido a un usuario puntual
   * se entrega solo a él; si es general, solo a los usuarios del módulo.
   */
  async notify(
    conversationId: string,
    params: Omit<CreateNotificationParams, 'area'>,
  ) {
    const area = await this.resolveConversationArea(conversationId);
    return this.notificationsService.notify({ ...params, area });
  }
}
