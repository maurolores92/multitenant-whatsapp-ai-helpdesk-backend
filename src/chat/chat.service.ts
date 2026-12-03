import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { EventsGateway } from '../notifications/events.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { AiSupportService } from '../ai/ai-support.service';
import { AgentArea, ConversationStatus, SenderType } from '@prisma/client';
import { resolveTenantAgent } from '../agents/agents.helper';
import { canAccessArea, resolveRecordArea, resolveUserAreas } from '../auth/area-access.helper';
import { ConversationQueryService } from './services/conversation-query.service';
import { hasConversationMemory } from '../agents/conversation-memory.policy';
import { AccountingReplyService } from '../accounting-outreach/accounting-reply.service';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly metaCloudApiService: MetaCloudApiService,
    private readonly eventsGateway: EventsGateway,
    private readonly notificationsService: NotificationsService,
    @Inject(forwardRef(() => AiSupportService))
    private readonly aiSupportService: AiSupportService,
    private readonly conversationQuery: ConversationQueryService,
    @Inject(forwardRef(() => AccountingReplyService))
    private readonly accountingReply: AccountingReplyService,
  ) {}

  /**
   * Procesa un mensaje entrante de un cliente recibido vía Webhook oficial
   */
  async handleIncomingCustomerMessage(params: {
    tenantId: string;
    agentId?: string;
    fromPhone: string;
    customerName?: string;
    text: string;
    whatsappMessageId: string;
    mediaUrl?: string;
    mediaType?: string;
  }) {
    const { tenantId, agentId, fromPhone, customerName, text, whatsappMessageId, mediaUrl, mediaType } = params;
    const resolvedAgent = await resolveTenantAgent(this.prisma, tenantId, { agentId });
    const targetAgentId = resolvedAgent?.id;
    const area = resolveRecordArea(resolvedAgent?.area);

    // 1. Deduplicación: Meta reintenta webhooks si no recibe 200 rápido
    const existingMessage = await this.prisma.message.findFirst({
      where: { whatsappMessageId },
    });
    if (existingMessage) {
      this.logger.warn(`Mensaje duplicado descartado: ${whatsappMessageId}`);
      return existingMessage;
    }

    // 2. Normalizar teléfono entrante con prefijo '+' (E.164) y buscar/registrar contacto de WhatsApp
    const digits = fromPhone.replace(/\D/g, '');
    const normalizedPhone = digits ? `+${digits}` : fromPhone.trim();
    const phoneCandidates = Array.from(new Set([normalizedPhone, digits, fromPhone.trim()].filter(Boolean)));

    let customer = await this.prisma.customer.findFirst({
      where: {
        tenantId,
        phone: { in: phoneCandidates },
      },
    });

    if (!customer) {
      customer = await this.prisma.customer.create({
        data: {
          tenantId,
          phone: normalizedPhone,
          name: customerName || `Cliente WhatsApp (${digits.slice(-4) || fromPhone.slice(-4)})`,
        },
      });
      this.logger.log(`Nuevo contacto WhatsApp creado para tenant ${tenantId}: ${customer.name} (${normalizedPhone})`);
    } else {
      const updateData: Record<string, any> = {};
      if (customer.phone !== normalizedPhone) {
        updateData.phone = normalizedPhone;
      }
      if (customerName && customer.name.startsWith('Cliente WhatsApp')) {
        updateData.name = customerName;
      }
      if (Object.keys(updateData).length > 0) {
        customer = await this.prisma.customer.update({
          where: { id: customer.id },
          data: updateData,
        });
      }
    }

    // 3. Buscar conversación activa (no resuelta) para este cliente y agente/línea o crear una nueva
    let conversation = await this.prisma.conversation.findFirst({
      where: {
        tenantId,
        customerId: customer.id,
        ...(targetAgentId ? { agentId: targetAgentId } : {}),
        status: {
          not: ConversationStatus.RESOLVED,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    // Opción A (módulos con memoria de conversación): si la conversación estaba siendo atendida por la IA
    // (BOT_HANDLING) y superó la ventana configurada (24 h), cerrarla y reiniciar una nueva.
    // Si estaba en WAITING_AGENT / AGENT_HANDLING, se conserva abierta para el técnico.
    if (
      conversation &&
      conversation.status === ConversationStatus.BOT_HANDLING &&
      resolvedAgent && hasConversationMemory(resolvedAgent.area)
    ) {
      const contextHours = resolvedAgent.aiContextHours ?? 24;
      const elapsedMs = Date.now() - new Date(conversation.lastMessageAt).getTime();
      if (elapsedMs > contextHours * 60 * 60 * 1000) {
        await this.prisma.conversation.update({
          where: { id: conversation.id },
          data: { status: ConversationStatus.RESOLVED },
        });
        await this.auditService.log({
          tenantId,
          action: 'CONVERSATION_AUTO_RESOLVED_24H',
          entity: 'Conversation',
          entityId: conversation.id,
          payload: { contextHours, reason: 'Inactividad mayor a ventana de memoria IA (Servicio Técnico)' },
        });
        this.logger.log(
          `Conversación ${conversation.id} cerrada automáticamente por superar ${contextHours}h sin actividad; iniciando sesión nueva para IA.`,
        );
        conversation = null;
      }
    }

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          tenantId,
          agentId: targetAgentId ?? null,
          customerId: customer.id,
          status: ConversationStatus.BOT_HANDLING, // Inicia con triaje IA
        },
      });
    }

    // 4. Guardar el mensaje entrante del cliente
    const message = await this.prisma.message.create({
      data: {
        tenantId,
        conversationId: conversation.id,
        senderType: SenderType.CUSTOMER,
        content: text,
        whatsappMessageId,
        mediaUrl: mediaUrl || null,
        mediaType: mediaType || null,
      },
    });

    // 5. Actualizar última actividad de la conversación
    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: new Date() },
    });

    // 6. Transmitir en tiempo real solo a los operadores del módulo de esta línea
    this.eventsGateway.emitToArea(tenantId, area, 'chat:new_message', {
      conversationId: conversation.id,
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
      },
      message,
    });

    if (conversation.status === ConversationStatus.WAITING_AGENT) {
      await this.notificationsService.notify({
        tenantId,
        type: 'chat.waiting_agent',
        area,
        title: `Mensaje de cliente: ${customer.name}`,
        body: text,
        link: `/chat/${conversation.id}`,
      });
    }

    // 7a. Contadores: la IA no conversa; solo se registra la respuesta (y el mensaje final del mes)
    if (resolvedAgent?.area === AgentArea.ACCOUNTING) {
      void this.accountingReply
        .handleReply({ tenantId, agentId: resolvedAgent.id, phone: customer.phone })
        .catch((err) => this.logger.error(`Error registrando respuesta de Contadores: ${err.message}`, err.stack));
      return { customer, conversation, message };
    }

    // 7. Si la conversación está en manos del Bot IA, programar triaje/respuesta sin bloquear el webhook de Meta
    if (conversation.status === ConversationStatus.BOT_HANDLING) {
      this.logger.log(`Programando respuesta IA en paralelo para conversación ${conversation.id}...`);
      void this.aiSupportService
        .scheduleCustomerMessage({
          tenantId,
          agentId: conversation.agentId ?? targetAgentId,
          conversationId: conversation.id,
          customerId: customer.id,
          messageText: text,
        })
        .catch((err) => {
          this.logger.error(`Error programando respuesta IA: ${err.message}`, err.stack);
        });
    }

    this.logger.log(
      `Mensaje recibido en conversación ${conversation.id} de cliente ${customer.phone}`,
    );

    return {
      customer,
      conversation,
      message,
    };
  }

  /**
   * Envía un mensaje como agente/técnico humano y registra la trazabilidad del operador
   */
  async sendAgentMessage(params: {
    tenantId: string;
    conversationId: string;
    userId: string;
    areas: AgentArea[];
    text: string;
  }) {
    const { tenantId, conversationId, userId, areas, text } = params;

    // 1. Validar existencia, aislamiento de tenant y acceso al módulo
    const conversation = await this.conversationQuery.findAccessibleConversation(tenantId, conversationId, areas);

    // 2. Obtener datos del operador
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, role: true },
    });

    if (!user) {
      throw new ForbiddenException('Usuario operador no encontrado');
    }

    // Cancelar respuesta IA pendiente si un operador responde manualmente antes de cumplirse el delay
    this.aiSupportService.cancelPendingReply(conversation.id);

    // 3. Despachar a Meta Cloud API usando la línea/agente dueño de la conversación
    const result = await this.metaCloudApiService.sendTextMessage({
      tenantId,
      agentId: conversation.agentId ?? undefined,
      to: conversation.customer.phone,
      text,
    });

    // 4. Persistir mensaje con trazabilidad del usuario (`senderUserId`)
    const savedMessage = await this.prisma.message.create({
      data: {
        tenantId,
        conversationId: conversation.id,
        senderType: SenderType.AGENT,
        senderUserId: user.id, // ¡TRAZABILIDAD OBLIGATORIA!
        content: text,
        whatsappMessageId: result.whatsappMessageId || undefined,
      },
      include: {
        senderUser: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
      },
    });

    // 5. Actualizar estado de la conversación (si estaba en espera pasa a AGENT_HANDLING)
    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        status: ConversationStatus.AGENT_HANDLING,
        assignedUserId: conversation.assignedUserId || user.id,
        lastMessageAt: new Date(),
      },
    });

    // 6. Registro de Auditoría
    await this.auditService.log({
      tenantId,
      userId: user.id,
      action: 'CHAT_MESSAGE_SENT',
      entity: 'Message',
      entityId: savedMessage.id,
      payload: {
        conversationId: conversation.id,
        customerPhone: conversation.customer.phone,
        operatorName: user.name,
      },
    });

    // 7. Transmitir por WebSockets a los operadores del módulo
    this.eventsGateway.emitToArea(tenantId, conversation.area, 'chat:message_sent', {
      conversationId: conversation.id,
      message: savedMessage,
      operator: {
        id: user.id,
        name: user.name,
        role: user.role,
      },
    });

    return savedMessage;
  }

  /**
   * Reasigna la conversación a otro técnico u operador
   */
  async assignConversation(
    tenantId: string,
    conversationId: string,
    targetUserId: string,
    actorUserId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.conversationQuery.findAccessibleConversation(tenantId, conversationId, areas);

    await this.assertTargetUserCanHandle(tenantId, targetUserId, conversation.area);

    this.aiSupportService.cancelPendingReply(conversationId);

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        assignedUserId: targetUserId,
        status: ConversationStatus.AGENT_HANDLING,
      },
      include: {
        assignedUser: { select: { id: true, name: true, role: true } },
      },
    });

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'CONVERSATION_ASSIGNED',
      entity: 'Conversation',
      entityId: conversationId,
      payload: { assignedToUserId: targetUserId },
    });

    // Notificar al usuario asignado y emitir actualización a la sala de la empresa
    await this.notificationsService.notify({
      tenantId,
      userId: targetUserId,
      type: 'chat.assigned',
      area: conversation.area,
      title: 'Conversación asignada',
      body: 'Se te ha asignado un chat de WhatsApp',
      link: `/chat/${conversationId}`,
    });

    this.eventsGateway.emitToArea(tenantId, conversation.area, 'chat:conversation_updated', {
      conversationId,
      status: ConversationStatus.AGENT_HANDLING,
      assignedUserId: targetUserId,
    });

    return updated;
  }

  /**
   * Marca una conversación como resuelta
   */
  async resolveConversation(
    tenantId: string,
    conversationId: string,
    actorUserId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.conversationQuery.findAccessibleConversation(tenantId, conversationId, areas);

    this.aiSupportService.cancelPendingReply(conversationId);

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: ConversationStatus.RESOLVED },
    });

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'CONVERSATION_RESOLVED',
      entity: 'Conversation',
      entityId: conversationId,
    });

    this.eventsGateway.emitToArea(tenantId, conversation.area, 'chat:conversation_updated', {
      conversationId,
      status: ConversationStatus.RESOLVED,
    });

    return updated;
  }

  /**
   * Tomar conversación por un operador humano (pausa las respuestas automáticas de la IA)
   */
  async takeOverConversation(
    tenantId: string,
    conversationId: string,
    userId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.conversationQuery.findAccessibleConversation(tenantId, conversationId, areas);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, role: true },
    });

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: ConversationStatus.AGENT_HANDLING,
        assignedUserId: userId,
      },
      include: ConversationQueryService.UPDATED_CONVERSATION_INCLUDE,
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'CONVERSATION_TAKEN_OVER',
      entity: 'Conversation',
      entityId: conversationId,
      payload: { takenByUserId: userId, userName: user?.name },
    });

    this.eventsGateway.emitToArea(tenantId, conversation.area, 'chat:conversation_updated', {
      conversationId,
      status: ConversationStatus.AGENT_HANDLING,
      assignedUserId: userId,
      assignedUser: user,
    });

    return updated;
  }

  /**
   * Devolver la conversación a la IA (reactiva las respuestas automáticas del bot)
   */
  async releaseConversationToBot(
    tenantId: string,
    conversationId: string,
    userId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.conversationQuery.findAccessibleConversation(tenantId, conversationId, areas);

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: ConversationStatus.BOT_HANDLING,
        assignedUserId: null,
      },
      include: ConversationQueryService.UPDATED_CONVERSATION_INCLUDE,
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'CONVERSATION_RELEASED_TO_BOT',
      entity: 'Conversation',
      entityId: conversationId,
    });

    this.eventsGateway.emitToArea(tenantId, conversation.area, 'chat:conversation_updated', {
      conversationId,
      status: ConversationStatus.BOT_HANDLING,
      assignedUserId: null,
      assignedUser: null,
    });

    return updated;
  }

  /** El usuario asignado debe pertenecer a la empresa, estar activo y tener acceso al módulo. */
  private async assertTargetUserCanHandle(tenantId: string, targetUserId: string, area: AgentArea) {
    const targetUser = await this.prisma.user.findFirst({
      where: { id: targetUserId, tenantId, isActive: true },
      select: { role: true, areas: true },
    });

    if (!targetUser || !canAccessArea(resolveUserAreas(targetUser), area)) {
      throw new BadRequestException('El usuario seleccionado no tiene acceso al módulo de esta conversación');
    }
  }
}
