import { NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { UserDeletionService } from './user-deletion.service';

describe('UserDeletionService', () => {
  const admin = { id: 'a1', role: Role.ADMIN, tenantId: 't1' };
  const target = {
    id: 'u1',
    name: 'Juan Técnico',
    email: 'juan@helpcopies.com',
    role: Role.OPERATOR,
    tenantId: 't1',
  };

  const build = (found: object | null = target) => {
    const user = {
      findFirst: jest.fn().mockResolvedValue(found),
      count: jest.fn().mockResolvedValue(2),
      update: jest.fn().mockReturnValue('update-op'),
    };
    const conversation = { updateMany: jest.fn().mockReturnValue('conv-op') };
    const ticket = { updateMany: jest.fn().mockReturnValue('ticket-op') };
    const userPermission = { deleteMany: jest.fn().mockReturnValue('perm-op') };
    const $transaction = jest
      .fn()
      .mockResolvedValue([{}, { count: 2 }, { count: 1 }, { count: 0 }]);
    const audit = { log: jest.fn() };
    const service = new UserDeletionService(
      {
        user,
        conversation,
        ticket,
        userPermission,
        $transaction,
      } as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { service, user, conversation, ticket, $transaction, audit };
  };

  it('no encuentra un usuario ya eliminado', async () => {
    const { service, user, $transaction } = build(null);

    await expect(service.delete('u1', admin)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1', deletedAt: null } }),
    );
    expect($transaction).not.toHaveBeenCalled();
  });

  it('lo da de baja, libera su email y sus chats y tickets abiertos', async () => {
    const { service, user, conversation, ticket, audit } = build();

    const result = await service.delete('u1', admin);

    const [updateArgs] = user.update.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(updateArgs.data).toMatchObject({
      isActive: false,
      email: 'eliminado-u1@usuario-eliminado.invalid',
    });
    expect(updateArgs.data.deletedAt).toBeInstanceOf(Date);
    expect(updateArgs.data.password).not.toBe('');
    expect(conversation.updateMany).toHaveBeenCalledWith({
      where: { assignedUserId: 'u1', status: 'AGENT_HANDLING' },
      data: { assignedUserId: null, status: 'WAITING_AGENT' },
    });
    const [ticketArgs] = ticket.updateMany.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(ticketArgs.data).toEqual({ assignedTechnicianId: null });
    const [auditArgs] = audit.log.mock.calls[0] as [Record<string, unknown>];
    expect(auditArgs).toMatchObject({
      action: 'USER_DELETED',
      userId: 'a1',
      payload: expect.objectContaining({
        userEmail: 'juan@helpcopies.com',
      }) as unknown,
    });
    expect(result).toEqual({ id: 'u1', releasedChats: 2, releasedTickets: 1 });
  });
});
