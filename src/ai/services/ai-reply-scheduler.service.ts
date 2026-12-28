import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AgentArea, MessageDeliveryStatus, SenderType } from '@prisma/client';
import { hasConversationMemory } from '../../agents/conversation-memory.policy';
import { PrismaService } from '../../prisma/prisma.service';
import { canSendAiReply } from '../ai-reply.policy';
import { CustomerReplyRequest, PreparedCustomerReply } from '../ai-reply.types';
import { AiSupportService } from '../ai-support.service';
import { ChatReviewService } from './chat-review.service';

const DEFAULT_DELAY_SECONDS = 60;
const RETRY_DELAY_MS = 60_000;
const MAX_ATTEMPTS = 3;
const MAX_RECOVERED_PER_RUN = 10;
const FAILURE_CAUSE = 'la IA no pudo responder después de varios intentos';

/**
 * Envía la respuesta de la IA cuando se cumple la demora de la línea. La respuesta pendiente queda guardada en la
 * conversación (`aiReplyDueAt`): si el servidor se reinicia o algo falla se retoma, y tras 3 fallos se crea un
 * ticket para que una persona revise el chat. Ningún mensaje queda sin respuesta en silencio.
 */
@Injectable()
export class AiReplySchedulerService implements OnModuleDestroy {
  private readonly logger = new Logger(AiReplySchedulerService.name);
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private readonly delivering = new Set<string>();
  private isRecovering = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiSupport: AiSupportService,
    private readonly chatReview: ChatReviewService,
  ) {}

  /** Al apagar solo se cortan los temporizadores: lo pendiente ya está guardado y se retoma al arrancar. */
  onModuleDestroy() {
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }

  /** Cuándo hay que responder un mensaje que llega ahora. Quien guarda el mensaje la persiste junto con él. */
  dueAtFor(
    agent: { area: AgentArea; aiResponseDelaySeconds?: number | null } | null,
    now = new Date(),
  ): Date {
    const delaySeconds = hasConversationMemory(agent?.area)
      ? (agent?.aiResponseDelaySeconds ?? DEFAULT_DELAY_SECONDS)
      : 0;
    return new Date(now.getTime() + delaySeconds * 1000);
  }

  /**
   * Prepara la respuesta de inmediato y la envía en `dueAt`. Un mensaje nuevo reemplaza al pendiente, así varios
   * mensajes seguidos reciben una sola respuesta.
   */
  schedule(request: CustomerReplyRequest, dueAt: Date): void {
    const { conversationId } = request;
    this.clearTimer(conversationId);

    const ready = this.aiSupport.prepareCustomerReply(request);
    ready.catch(() => undefined); // El error se atiende al momento de enviar

    const timer = setTimeout(
      () => {
        this.pending.delete(conversationId);
        void this.deliver(request, dueAt, () => ready);
      },
      Math.max(0, dueAt.getTime() - Date.now()),
    );
    this.pending.set(conversationId, timer);
  }

  /** Descarta la respuesta pendiente (ej. un operador contestó antes). */
  async cancelPendingReply(conversationId: string): Promise<void> {
    this.clearTimer(conversationId);
    try {
      await this.prisma.conversation.updateMany({
        where: { id: conversationId, aiReplyDueAt: { not: null } },
        data: { aiReplyDueAt: null, aiReplyAttempts: 0 },
      });
    } catch (error) {
      this.logger.error(
        `No se pudo descartar la respuesta pendiente de ${conversationId}: ${(error as Error).message}`,
      );
    }
  }

  @Cron('*/30 * * * * *', { name: 'ai-reply-recovery' })
  async handleTick() {
    if (this.isRecovering) return;
    this.isRecovering = true;
    try {
      await this.recoverOverdueReplies();
    } catch (error) {
      this.logger.error(
        `Error retomando respuestas pendientes: ${(error as Error).message}`,
      );
    } finally {
      this.isRecovering = false;
    }
  }

  /** Retoma las respuestas vencidas que no está atendiendo este proceso (reinicio o intento fallido). */
  async recoverOverdueReplies(now = new Date()): Promise<void> {
    const overdue = await this.prisma.conversation.findMany({
      where: {
        aiReplyDueAt: { lte: now },
        id: { notIn: [...this.pending.keys(), ...this.delivering] },
      },
      orderBy: { aiReplyDueAt: 'asc' },
      take: MAX_RECOVERED_PER_RUN,
      select: {
        id: true,
        tenantId: true,
        agentId: true,
        customerId: true,
        aiReplyDueAt: true,
        aiReplyAttempts: true,
        messages: {
          where: { senderType: SenderType.CUSTOMER },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { content: true },
        },
      },
    });

    await Promise.all(
      overdue.map(async (conversation) => {
        const dueAt = conversation.aiReplyDueAt;
        if (!dueAt) return;

        const request: CustomerReplyRequest = {
          tenantId: conversation.tenantId,
          agentId: conversation.agentId ?? undefined,
          conversationId: conversation.id,
          customerId: conversation.customerId,
          messageText: conversation.messages[0]?.content ?? '',
        };
        if (await this.wasAlreadyAnswered(conversation.id, dueAt)) {
          return this.markDone(conversation.id, dueAt);
        }
        this.logger.warn(
          `Retomando respuesta pendiente de ${conversation.id} (fallos previos: ${conversation.aiReplyAttempts})`,
        );
        return this.deliver(request, dueAt, () =>
          this.aiSupport.prepareCustomerReply(request),
        );
      }),
    );
  }

  private async deliver(
    request: CustomerReplyRequest,
    dueAt: Date,
    prepare: () => Promise<PreparedCustomerReply | null>,
  ): Promise<void> {
    const { conversationId } = request;
    this.delivering.add(conversationId);
    try {
      const prepared = await prepare();
      // Llegó otro mensaje mientras se preparaba: su respuesta ya contempla este
      if (this.pending.has(conversationId)) return;

      // El estado se consulta al final: un operador puede tomar el chat mientras la IA prepara la respuesta
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { status: true },
      });
      if (prepared && canSendAiReply(conversation?.status)) {
        await this.aiSupport.dispatchPreparedReply(prepared);
      }
      await this.markDone(conversationId, dueAt);
    } catch (error) {
      this.logger.error(
        `Falló la respuesta de la IA para ${conversationId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      await this.registerFailure(request, dueAt).catch((err: Error) =>
        // Sigue vencida en la base: la retoma el próximo ciclo
        this.logger.error(
          `No se pudo registrar el fallo de ${conversationId}: ${err.message}`,
        ),
      );
    } finally {
      this.delivering.delete(conversationId);
    }
  }

  private async registerFailure(request: CustomerReplyRequest, dueAt: Date) {
    const { conversationId } = request;
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { status: true, aiReplyDueAt: true, aiReplyAttempts: true },
    });
    // Otro mensaje la reemplazó, o un operador ya se hizo cargo
    if (conversation?.aiReplyDueAt?.getTime() !== dueAt.getTime()) return;
    if (!canSendAiReply(conversation.status)) {
      return this.markDone(conversationId, dueAt);
    }

    const attempts = conversation.aiReplyAttempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      await this.chatReview.requestReview(request, FAILURE_CAUSE);
      return this.markDone(conversationId, dueAt);
    }

    await this.prisma.conversation.updateMany({
      where: { id: conversationId, aiReplyDueAt: dueAt },
      data: {
        aiReplyAttempts: attempts,
        aiReplyDueAt: new Date(Date.now() + RETRY_DELAY_MS),
      },
    });
  }

  /** Se llegó a contestar, pero el servidor se cortó antes de registrarlo. */
  private async wasAlreadyAnswered(conversationId: string, dueAt: Date) {
    const reply = await this.prisma.message.findFirst({
      where: {
        conversationId,
        senderType: SenderType.BOT,
        createdAt: { gte: dueAt },
        OR: [
          { deliveryStatus: null },
          { deliveryStatus: { not: MessageDeliveryStatus.FAILED } },
        ],
      },
      select: { id: true },
    });
    return reply !== null;
  }

  /** Solo si sigue siendo la misma respuesta: no pisa la de un mensaje posterior. */
  private async markDone(conversationId: string, dueAt: Date) {
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, aiReplyDueAt: dueAt },
      data: { aiReplyDueAt: null, aiReplyAttempts: 0 },
    });
  }

  private clearTimer(conversationId: string) {
    clearTimeout(this.pending.get(conversationId));
    this.pending.delete(conversationId);
  }
}
