import { Injectable, NotFoundException } from '@nestjs/common';
import { AgentArea, ConversationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  buildAgentAreaFilter,
  canAccessArea,
  resolveRecordArea,
} from '../../auth/area-access.helper';
import { loadActiveVipPhones } from '../../vip-contacts/vip-conversation.filter';

/** Tamaño de página del historial. La pantalla de chat usa el mismo valor para saber si hay más. */
const MESSAGES_PAGE_SIZE = 100;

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

    const conversations = await this.prisma.conversation.findMany({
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
        lastReadBy: { select: { id: true, name: true } },
        _count: { select: { messages: true } },
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          include: { senderUser: { select: { id: true, name: true } } },
        },
        tickets: LATEST_TICKET_SELECT,
      },
      orderBy: { lastMessageAt: 'desc' },
    });

    const [unread, vipPhones] = await Promise.all([
      this.countUnreadMessages(conversations.map((c) => c.id)),
      loadActiveVipPhones(this.prisma, tenantId),
    ]);

    return conversations.map((c) => ({
      ...c,
      unreadCount: unread.get(c.id) ?? 0,
      // La IA de Soporte Técnico no le responde a un Cliente VIP activo
      isVip:
        resolveRecordArea(c.agent?.area) === AgentArea.TECHNICAL_SERVICE &&
        vipPhones.has(c.customer.phone),
    }));
  }

  /**
   * Mensajes del cliente posteriores a la última lectura de cada conversación
   * (todos, si nadie la leyó todavía).
   */
  private async countUnreadMessages(
    conversationIds: string[],
  ): Promise<Map<string, number>> {
    if (conversationIds.length === 0) return new Map();

    const rows = await this.prisma.$queryRaw<
      { conversationId: string; unread: number }[]
    >(Prisma.sql`
      SELECT m."conversationId", COUNT(*)::int AS unread
      FROM messages m
      JOIN conversations c ON c.id = m."conversationId"
      WHERE m."conversationId" IN (${Prisma.join(conversationIds)})
        AND m."senderType" = 'CUSTOMER'
        AND (c."lastReadAt" IS NULL OR m."createdAt" > c."lastReadAt")
      GROUP BY m."conversationId"
    `);

    return new Map(rows.map((r) => [r.conversationId, Number(r.unread)]));
  }

  /** Registra que el usuario leyó la conversación (lectura compartida por el equipo). */
  async markAsRead(
    tenantId: string,
    conversationId: string,
    userId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.findAccessibleConversation(
      tenantId,
      conversationId,
      areas,
    );

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { lastReadAt: new Date(), lastReadByUserId: userId },
      select: {
        id: true,
        lastReadAt: true,
        lastReadBy: { select: { id: true, name: true } },
      },
    });

    return { ...updated, area: conversation.area };
  }

  /**
   * Últimos mensajes de una conversación accesible para el usuario, del más viejo al más nuevo. Con `before`
   * (id de un mensaje) devuelve los anteriores a ese, para recorrer el historial hacia atrás.
   */
  async getConversationMessages(
    tenantId: string,
    conversationId: string,
    areas: AgentArea[],
    options: { limit?: number; before?: string } = {},
  ) {
    await this.findAccessibleConversation(tenantId, conversationId, areas);

    const { limit, before } = options;
    const latestFirst = await this.prisma.message.findMany({
      where: { conversationId },
      include: {
        senderUser: { select: { id: true, name: true, role: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      take: Math.min(
        limit && limit > 0 ? Math.floor(limit) : MESSAGES_PAGE_SIZE,
        MESSAGES_PAGE_SIZE,
      ),
    });
    return latestFirst.reverse();
  }

  /** Include estándar para devolver una conversación actualizada a la consola de chat. */
  static readonly UPDATED_CONVERSATION_INCLUDE = {
    customer: true,
    assignedUser: { select: { id: true, name: true, role: true } },
    tickets: LATEST_TICKET_SELECT,
  };
}
