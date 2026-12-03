import { Injectable, NotFoundException } from '@nestjs/common';
import { AgentArea, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  buildAgentAreaFilter,
  canAccessArea,
  resolveRecordArea,
} from '../../auth/area-access.helper';

const LATEST_TICKET_SELECT = {
  take: 1,
  orderBy: { createdAt: 'desc' as const },
  select: {
    id: true,
    title: true,
    serviceType: true,
    priority: true,
    status: true,
    aiDiagnostic: true,
  },
};

/**
 * Lecturas de conversaciones y control de acceso por módulo (área):
 * un usuario solo ve conversaciones de las líneas de WhatsApp de sus áreas.
 */
@Injectable()
export class ConversationQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Devuelve la conversación si pertenece a la empresa y a un área del usuario.
   * Responde 404 (no 403) para no revelar conversaciones de otros módulos.
   */
  async findAccessibleConversation(
    tenantId: string,
    conversationId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      include: {
        customer: true,
        agent: { select: { id: true, area: true } },
      },
    });

    if (!conversation || !canAccessArea(areas, conversation.agent?.area)) {
      throw new NotFoundException('Conversación no encontrada o no autorizada');
    }

    return {
      ...conversation,
      area: resolveRecordArea(conversation.agent?.area),
    };
  }

  /**
   * Conversaciones de la empresa visibles para el usuario, con filtros opcionales.
   * Un filtro de área ajeno a las áreas del usuario devuelve una lista vacía.
   */
  async getConversations(
    tenantId: string,
    userAreas: AgentArea[],
    status?: ConversationStatus,
    options?: { area?: AgentArea; agentId?: string },
  ) {
    const visibleAreas = options?.area
      ? userAreas.filter((area) => area === options.area)
      : userAreas;

    return this.prisma.conversation.findMany({
      where: {
        tenantId,
        ...(status ? { status } : {}),
        ...(options?.agentId ? { agentId: options.agentId } : {}),
        ...buildAgentAreaFilter(visibleAreas),
      },
      include: {
        agent: {
          select: {
            id: true,
            code: true,
            name: true,
            area: true,
            whatsappPhone: true,
          },
        },
        customer: {
          include: {
            equipments: {
              select: {
                id: true,
                name: true,
                brand: true,
                model: true,
                serialNumber: true,
                status: true,
              },
            },
          },
        },
        assignedUser: { select: { id: true, name: true, role: true } },
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          include: { senderUser: { select: { id: true, name: true } } },
        },
        tickets: LATEST_TICKET_SELECT,
      },
      orderBy: { lastMessageAt: 'desc' },
    });
  }

  /** Historial de mensajes de una conversación accesible para el usuario. */
  async getConversationMessages(
    tenantId: string,
    conversationId: string,
    areas: AgentArea[],
    limit = 100,
  ) {
    await this.findAccessibleConversation(tenantId, conversationId, areas);

    return this.prisma.message.findMany({
      where: { conversationId },
      include: {
        senderUser: { select: { id: true, name: true, role: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  /** Include estándar para devolver una conversación actualizada a la consola de chat. */
  static readonly UPDATED_CONVERSATION_INCLUDE = {
    customer: true,
    assignedUser: { select: { id: true, name: true, role: true } },
    tickets: LATEST_TICKET_SELECT,
  };
}
