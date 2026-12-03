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
import { SendChatMessageDto } from './dto/send-chat-message.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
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
  ) {}

  /**
   * Obtener todas las conversaciones de la empresa con filtros opcionales por estado, área o agente
   */
  @RequirePermissions(PERMISSIONS.READ_CHATS)
  @Get('conversations')
  async getConversations(
    @CurrentTenant() tenantId: string,
    @CurrentUser('areas') areas: AgentArea[],
    @Query('status') status?: ConversationStatus,
    @Query('area') area?: AgentArea,
    @Query('agentId') agentId?: string,
  ) {
    return this.conversationQuery.getConversations(tenantId, areas, status, { area, agentId });
  }

  /**
   * Obtener el historial de mensajes de un chat específico
   */
  @RequirePermissions(PERMISSIONS.READ_CHATS)
  @Get('conversations/:id/messages')
  async getConversationMessages(
    @CurrentTenant() tenantId: string,
    @CurrentUser('areas') areas: AgentArea[],
    @Param('id') conversationId: string,
    @Query('limit') limit?: number,
  ) {
    return this.conversationQuery.getConversationMessages(
      tenantId,
      conversationId,
      areas,
      limit ? Number(limit) : 100,
    );
  }

  /**
   * Enviar mensaje oficial por WhatsApp como operador humano
   * (Queda asentado qué usuario envió el mensaje)
   */
  @RequirePermissions(PERMISSIONS.SEND_CHAT_MESSAGE)
  @Post('conversations/:id/messages')
  async sendAgentMessage(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('areas') areas: AgentArea[],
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
   * Reasignar la conversación a otro técnico o agente
   */
  @RequirePermissions(PERMISSIONS.ASSIGN_CONVERSATION)
  @Patch('conversations/:id/assign')
  async assignConversation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @CurrentUser('areas') areas: AgentArea[],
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
  @RequirePermissions(PERMISSIONS.RESOLVE_CONVERSATION)
  @Patch('conversations/:id/resolve')
  async resolveConversation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') actorUserId: string,
    @CurrentUser('areas') areas: AgentArea[],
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
  @RequirePermissions(PERMISSIONS.SEND_CHAT_MESSAGE)
  @Patch('conversations/:id/take-over')
  async takeOverConversation(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('areas') areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.chatService.takeOverConversation(tenantId, conversationId, userId, areas);
  }

  /**
   * Devolver la conversación a la IA (reactiva el bot)
   */
  @RequirePermissions(PERMISSIONS.SEND_CHAT_MESSAGE)
  @Patch('conversations/:id/release-to-bot')
  async releaseConversationToBot(
    @CurrentTenant() tenantId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('areas') areas: AgentArea[],
    @Param('id') conversationId: string,
  ) {
    return this.chatService.releaseConversationToBot(tenantId, conversationId, userId, areas);
  }
}
