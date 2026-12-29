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
import { AiReplySchedulerService } from '../ai/services/ai-reply-scheduler.service';
import {
  AgentArea,
  ConversationStatus,
  MessageDeliveryStatus,
  SenderType,
} from '@prisma/client';
import { resolveTenantAgent } from '../agents/agents.helper';
import { canAccessArea, resolveRecordArea, resolveUserAreas } from '../auth/area-access.helper';
import { ConversationQueryService } from './services/conversation-query.service';
import { InboundCustomerResolver } from './services/inbound-customer.resolver';
import { InboundMessageParams, InboundMessageService } from './services/inbound-message.service';
import { ActiveConversationService } from './services/active-conversation.service';
import { ReleasedChatService } from './services/released-chat.service';
import { ContactMessageQueue } from './services/contact-message-queue';
import { toDeliveryFields } from '../whatsapp/message-delivery.mapper';
import { answerHandoff, closeHandoffs } from './conversation-handoff.recorder';

interface OutgoingEchoParams {
  tenantId: string;
  agentId?: string;
  toPhone: string;
  customerName?: string;
  text: string;
  whatsappMessageId?: string;
  mediaUrl?: string;
  mediaType?: string;
}

type AccessibleConversation = Awaited<ReturnType<ConversationQueryService['findAccessibleConversation']>>;

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly metaCloudApiService: MetaCloudApiService,
    private readonly eventsGateway: EventsGateway,
    private readonly notificationsService: NotificationsService,
    @Inject(forwardRef(() => AiReplySchedulerService))
    private readonly aiReplies: AiReplySchedulerService,
    private readonly conversationQuery: ConversationQueryService,
    private readonly inboundCustomer: InboundCustomerResolver,
    private readonly inboundMessages: InboundMessageService,
    private readonly activeConversation: ActiveConversationService,
    private readonly contactQueue: ContactMessageQueue,
    private readonly releasedChat: ReleasedChatService,
  ) {}

  /**
   * Procesa un mensaje entrante de un cliente recibido vía Webhook oficial (de a uno por contacto)
   */
  async handleIncomingCustomerMessage(params: InboundMessageParams) {
    return this.contactQueue.run(params.tenantId, params.fromPhone, () => this.inboundMessages.receive(params));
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
    await this.aiReplies.cancelPendingReply(conversation.id);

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
        ...toDeliveryFields(result),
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

    await answerHandoff(this.prisma, conversation.id, savedMessage.createdAt);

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

    await this.aiReplies.cancelPendingReply(conversationId);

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

    await this.aiReplies.cancelPendingReply(conversationId);

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: ConversationStatus.RESOLVED, resolvedAt: new Date() },
    });
    await closeHandoffs(this.prisma, conversationId);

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
   * Marca la conversación como leída por el operador y avisa al resto del equipo
   * (la bandeja muestra quién la leyó por última vez y reinicia los no leídos).
   */
  async markConversationRead(
    tenantId: string,
    conversationId: string,
    userId: string,
    areas: AgentArea[],
  ) {
    const { area, ...read } = await this.conversationQuery.markAsRead(
      tenantId,
      conversationId,
      userId,
      areas,
    );

    this.eventsGateway.emitToArea(tenantId, area, 'chat:conversation_updated', {
      conversationId,
      lastReadAt: read.lastReadAt,
      lastReadBy: read.lastReadBy,
      unreadCount: 0,
    });

    return read;
  }

  /**
   * Devolver la conversación a la IA. Si el cliente quedó esperando respuesta, la IA lee la charla (incluido lo que
   * escribió el operador), contesta y crea el ticket si corresponde.
   */
  async releaseConversationToBot(
    tenantId: string,
    conversationId: string,
    userId: string,
    areas: AgentArea[],
  ) {
    const conversation = await this.conversationQuery.findAccessibleConversation(tenantId, conversationId, areas);

    // En la cola del contacto: un mensaje que llega justo ahora se procesa antes o después, nunca a la vez
    return this.contactQueue.run(tenantId, conversation.customer.phone, () => this.releaseToBot(conversation, userId));
  }

  private async releaseToBot(conversation: AccessibleConversation, userId: string) {
    const { tenantId, id: conversationId } = conversation;
    const unanswered = await this.releasedChat.findUnansweredMessage(conversation);
    const replyDueAt = new Date();

    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: ConversationStatus.BOT_HANDLING,
        assignedUserId: null,
        ...(unanswered ? { aiReplyDueAt: replyDueAt, aiReplyAttempts: 0 } : {}),
      },
      include: ConversationQueryService.UPDATED_CONVERSATION_INCLUDE,
    });
    if (unanswered) this.aiReplies.schedule(unanswered, replyDueAt);
    await closeHandoffs(this.prisma, conversationId);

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

  /**
   * Sincroniza un mensaje saliente enviado manualmente desde la app móvil WhatsApp Business
   * en modo Coexistencia (`smb_message_echoes`): lo guarda en la conversación, cancela cualquier
   * respuesta IA pendiente y pasa el chat a `AGENT_HANDLING` para evitar doble respuesta.
   */
  async handleOutgoingEchoMessage(params: OutgoingEchoParams) {
    return this.contactQueue.run(params.tenantId, params.toPhone, () => this.syncOutgoingEcho(params));
  }

  private async syncOutgoingEcho(params: OutgoingEchoParams) {
    const {
      tenantId,
      agentId,
      toPhone,
      customerName,
      text,
      whatsappMessageId,
      mediaUrl,
      mediaType,
    } = params;

    const existingMessage = await this.findMessageByWhatsappId(whatsappMessageId);
    if (existingMessage) {
      this.logger.warn(`Eco saliente duplicado descartado: ${whatsappMessageId}`);
      return existingMessage;
    }

    const resolvedAgent = await resolveTenantAgent(this.prisma, tenantId, { agentId });
    const targetAgentId = resolvedAgent?.id;
    const area = resolveRecordArea(resolvedAgent?.area);

    const customer = await this.inboundCustomer.resolve(tenantId, toPhone, customerName);

    let conversation = await this.activeConversation.findOpen({
      tenantId,
      customerId: customer.id,
      agentId: targetAgentId,
    });

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          tenantId,
          agentId: targetAgentId ?? null,
          customerId: customer.id,
          status: ConversationStatus.AGENT_HANDLING,
        },
      });
    }

    // Si había una respuesta IA en cola (ventana de 60s), cancelarla porque ya respondió un humano
    await this.aiReplies.cancelPendingReply(conversation.id);

    const message = await this.prisma.message.create({
      data: {
        tenantId,
        conversationId: conversation.id,
        senderType: SenderType.AGENT,
        senderUserId: null,
        content: text,
        whatsappMessageId: whatsappMessageId || null,
        mediaUrl: mediaUrl || null,
        mediaType: mediaType || null,
        deliveryStatus: MessageDeliveryStatus.SENT,
      },
    });

    // Respuesta desde el celular de WhatsApp Business: también la escribió una persona
    await answerHandoff(this.prisma, conversation.id, message.createdAt);

    const previousStatus = conversation.status;
    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        status: ConversationStatus.AGENT_HANDLING,
        lastMessageAt: new Date(),
      },
    });

    await this.auditService.log({
      tenantId,
      action: 'CHAT_ECHO_MESSAGE_SYNCED',
      entity: 'Message',
      entityId: message.id,
      payload: {
        conversationId: conversation.id,
        customerPhone: customer.phone,
        whatsappMessageId: whatsappMessageId || null,
      },
    });

    this.eventsGateway.emitToArea(tenantId, area, 'chat:new_message', {
      conversationId: conversation.id,
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
      },
      message,
    });

    if (previousStatus !== ConversationStatus.AGENT_HANDLING) {
      this.eventsGateway.emitToArea(tenantId, area, 'chat:conversation_updated', {
        conversationId: conversation.id,
        status: ConversationStatus.AGENT_HANDLING,
      });
    }

    this.logger.log(
      `Eco WhatsApp Business sincronizado en conversación ${conversation.id} hacia ${customer.phone}`,
    );

    return { customer, conversation, message };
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

  private async findMessageByWhatsappId(whatsappMessageId?: string) {
    if (!whatsappMessageId) return null;
    return this.prisma.message.findFirst({ where: { whatsappMessageId } });
  }

}
