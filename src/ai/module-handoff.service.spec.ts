import { ConversationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { ConversationEventsPublisher } from '../notifications/conversation-events.publisher';
import { ModuleHandoffService } from './module-handoff.service';

// Evita cargar el gateway de websockets (y sus dependencias ESM) al importar el publicador
jest.mock('../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

describe('ModuleHandoffService', () => {
  it('debe pasar el chat a espera de operador sin crear tickets', async () => {
    const prisma = {
      conversation: { update: jest.fn() },
      ticket: { create: jest.fn() },
    };
    const events = { notify: jest.fn(), emit: jest.fn() };
    const service = new ModuleHandoffService(
      prisma as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
      events as unknown as ConversationEventsPublisher,
    );

    await service.handOffToHuman({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerName: 'Juan',
      reason: 'Consulta de facturación',
    });

    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'conv-1' },
      data: {
        status: ConversationStatus.WAITING_AGENT,
        aiDiagnostic: 'Consulta de facturación',
      },
    });
    expect(prisma.ticket.create).not.toHaveBeenCalled();
    expect(events.notify).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({ link: '/chat/conv-1' }),
    );
  });
});
