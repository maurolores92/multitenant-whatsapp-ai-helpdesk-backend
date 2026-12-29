import { Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Derivaciones a operadores (tabla conversation_handoffs): de acá sale "El equipo responde una derivación en".
 * Una derivación abre cuando la IA pasa el chat a la cola, se responde con el primer mensaje escrito por una
 * persona y se cierra sin respuesta si el chat termina o vuelve a la IA antes. Es solo una métrica: un error al
 * registrarla se loguea y no corta la atención del chat.
 */
type HandoffClient = Pick<PrismaService, 'conversationHandoff'>;

const logger = new Logger('ConversationHandoff');

const safely = async (action: string, run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    logger.warn(
      `No se pudo registrar la derivación (${action}): ${(error as Error).message}`,
    );
  }
};

/** La IA derivó el chat a la cola de operadores. Si ya hay una derivación abierta, sigue contando esa. */
export const openHandoff = (
  prisma: HandoffClient,
  tenantId: string,
  conversationId: string,
  at = new Date(),
) =>
  safely('abrir', async () => {
    const open = await prisma.conversationHandoff.findFirst({
      where: { conversationId, closedAt: null },
      select: { id: true },
    });
    if (open) return;
    await prisma.conversationHandoff.create({
      data: { tenantId, conversationId, startedAt: at },
    });
  });

/** Una persona le escribió al cliente: responde la derivación abierta, si la hay. */
export const answerHandoff = (
  prisma: HandoffClient,
  conversationId: string,
  at = new Date(),
) =>
  safely('responder', () =>
    prisma.conversationHandoff.updateMany({
      where: { conversationId, closedAt: null },
      data: { respondedAt: at, closedAt: at },
    }),
  );

/** El chat terminó o volvió a la IA sin que una persona contestara: la derivación no cuenta en los tiempos. */
export const closeHandoffs = (
  prisma: HandoffClient,
  conversationIds: string | string[],
  at = new Date(),
) =>
  safely('cerrar', () =>
    prisma.conversationHandoff.updateMany({
      where: {
        conversationId: {
          in: Array.isArray(conversationIds)
            ? conversationIds
            : [conversationIds],
        },
        closedAt: null,
      },
      data: { closedAt: at },
    }),
  );
