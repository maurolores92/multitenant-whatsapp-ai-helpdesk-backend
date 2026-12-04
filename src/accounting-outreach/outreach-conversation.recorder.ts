import { SenderType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DeliveryFields } from '../whatsapp/message-delivery.mapper';

/**
 * Registra un mensaje enviado por el sistema en la conversación de la línea de Contadores,
 * para que los operadores lo vean en Chats de IA. Crea el contacto y la conversación si no existen.
 */
export const recordOutreachMessage = async (
  prisma: PrismaService,
  params: {
    tenantId: string;
    agentId: string;
    phone: string;
    contactName: string;
    content: string;
    delivery: DeliveryFields;
  },
) => {
  const { tenantId, agentId, phone, contactName, content, delivery } = params;

  const customer = await prisma.customer.upsert({
    where: { tenantId_phone: { tenantId, phone } },
    update: {},
    create: { tenantId, phone, name: contactName },
  });

  const existing = await prisma.conversation.findFirst({
    where: {
      tenantId,
      agentId,
      customerId: customer.id,
      status: { not: 'RESOLVED' },
    },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  const conversationId =
    existing?.id ??
    (
      await prisma.conversation.create({
        data: { tenantId, agentId, customerId: customer.id },
      })
    ).id;

  const now = new Date();
  await prisma.message.create({
    data: {
      tenantId,
      conversationId,
      senderType: SenderType.BOT,
      content,
      ...delivery,
    },
  });
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: now },
  });
};

/** Texto que verá el operador: reemplaza {{1}} por el nombre del cliente. */
export const renderOutreachBody = (body: string, clientName: string) =>
  body.replace(/\{\{1\}\}/g, clientName);
