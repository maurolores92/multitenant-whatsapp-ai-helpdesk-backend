import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ChatService } from './chat.service';
import { ConversationQueryService } from './services/conversation-query.service';
import { SupportGreetingService } from './services/support-greeting.service';
import { ChatAiEvaluationService } from '../ai/services/chat-ai-evaluation.service';
import { SendChatMessageDto } from './dto/send-chat-message.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { ChatAreas } from '../auth/decorators/chat-areas.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentTenant } from '../auth/decorators/current-tenant.decorator';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AgentArea, ConversationStatus } from '@prisma/client';

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly conversationQuery: ConversationQueryService,
    private readonly supportGreeting: SupportGreetingService,
    private readonly aiEvaluation: ChatAiEvaluationService,
  ) {}

  /**
   * Obtener todas las conversaciones de la empresa con filtros opcionales por estado, área o agente
   */
  @Get('conversations')
  async getConversations(
    @CurrentTenant() tenantId: string,
    @ChatAreas(PERMISSIONS.READ_CHATS) areas: AgentArea[],
    @Query('status') status?: ConversationStatus,
    @Query('area') area?: AgentArea,
    @Query('agentId') agentId?: string,
  ) {
    return this.conversationQuery.getConversations(tenantId, areas, status, {
      area,
      agentId,
    });
  }

  /**
   * Obtener el historial de mensajes de un chat específico
   */
  @Get('conversations/:id/messages')
  async getConversationMessages(
    @CurrentTenant() tenantId: string,
    @ChatAreas(PERMISSIONS.READ_CHATS) areas: AgentArea[],
    @Param('id') conversationId: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.conversationQuery.getConversationMessages(
      tenantId,
      conversationId,
      areas,
      { limit: limit ? Number(limit) : undefined, before },
    );
  }

  /**
   * Marcar la conversación como leída por el operador autenticado
   */
  @Patch('conversations/:id/read')
  async markConversationRead(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.READ_CHATS) areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.chatService.markConversationRead(
      tenantId,
      conversationId,
      userId,
      areas,
    );
  }

  /**
   * Enviar mensaje oficial por WhatsApp como operador humano
   * (Queda asentado qué usuario envió el mensaje)
   */
  @Post('conversations/:id/messages')
  async sendAgentMessage(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.SEND_CHAT_MESSAGE) areas: AgentArea[],
    @Param('id') conversationId: string,
    @Body() dto: SendChatMessageDto,
  ) {
    return this.chatService.sendAgentMessage({
      tenantId,
      conversationId,
      userId,
      areas,
      text: dto.content,
    });
  }

  /**
   * Saludar al cliente con la plantilla aprobada (Soporte Técnico, fuera de la ventana de 24 h)
   */
  @Post('conversations/:id/greeting')
  async sendGreeting(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.SEND_CHAT_MESSAGE) areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.supportGreeting.send({
      tenantId,
      conversationId,
      userId,
      areas,
    });
  }

  /**
   * Reasignar la conversación a otro técnico o agente
   */
  @Patch('conversations/:id/assign')
  async assignConversation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @ChatAreas(PERMISSIONS.ASSIGN_CONVERSATION) areas: AgentArea[],
    @Param('id') conversationId: string,
    @Body('targetUserId') targetUserId: string,
  ) {
    return this.chatService.assignConversation(
      tenantId,
      conversationId,
      targetUserId,
      actorUserId,
      areas,
    );
  }

  /**
   * Marcar la conversación como resuelta
   */
  @Patch('conversations/:id/resolve')
  async resolveConversation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @ChatAreas(PERMISSIONS.RESOLVE_CONVERSATION) areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.chatService.resolveConversation(
      tenantId,
      conversationId,
      actorUserId,
      areas,
    );
  }

  /**
   * Tomar la conversación por el operador autenticado (silencia el bot)
   */
  @Patch('conversations/:id/take-over')
  async takeOverConversation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.SEND_CHAT_MESSAGE) areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.chatService.takeOverConversation(
      tenantId,
      conversationId,
      userId,
      areas,
    );
  }

  /**
   * "Evaluar chat con IA": la IA relee el chat y propone el ticket que faltó. No le envía nada al cliente.
   * Solo el superadministrador: no es un permiso asignable a otros usuarios.
   */
  @UseGuards(SuperAdminGuard)
  @Post('conversations/:id/ai-evaluation')
  async evaluateWithAi(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.SEND_CHAT_MESSAGE) areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    const conversation =
      await this.conversationQuery.findAccessibleConversation(
        tenantId,
        conversationId,
        areas,
      );
    return this.aiEvaluation.evaluate({ tenantId, userId, conversation });
  }

  /**
   * Crea el ticket (o agrega la nota) que propuso la evaluación, sin avisarle al cliente ni cambiar el chat.
   * Solo el superadministrador.
   */
  @UseGuards(SuperAdminGuard)
  @Post('conversations/:id/ai-evaluation/:evaluationId/confirm')
  async confirmAiEvaluation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.SEND_CHAT_MESSAGE) areas: AgentArea[],
    @Param('id') conversationId: string,
    @Param('evaluationId') evaluationId: string,
  ) {
    await this.conversationQuery.findAccessibleConversation(
      tenantId,
      conversationId,
      areas,
    );
    return this.aiEvaluation.confirm({
      tenantId,
      userId,
      conversationId,
      evaluationId,
    });
  }

  /**
   * Devolver la conversación a la IA (reactiva el bot)
   */
  @Patch('conversations/:id/release-to-bot')
  async releaseConversationToBot(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @ChatAreas(PERMISSIONS.SEND_CHAT_MESSAGE) areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.chatService.releaseConversationToBot(
      tenantId,
      conversationId,
      userId,
      areas,
    );
  }
}
