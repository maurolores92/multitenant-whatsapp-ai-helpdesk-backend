import { Injectable, NotFoundException } from '@nestjs/common';
import { ConversationStatus, Role, TicketStatus } from '@prisma/client';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  UserDeletionActor,
  assertCanDeleteUser,
  deletedUserEmail,
} from '../user-deletion.policy';

const CLOSED_TICKET_STATUSES = [TicketStatus.RESOLVED, TicketStatus.CANCELLED];

/**
 * Elimina un usuario sin borrar el historial: deja de aparecer y de poder entrar, pero su nombre sigue
 * en los mensajes, chats, tickets y auditoría. Los chats y tickets abiertos que tenía asignados vuelven
 * a quedar libres para que otro los tome.
 */
@Injectable()
export class UserDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async delete(id: string, currentUser: UserDeletionActor) {
    const target = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true, email: true, role: true, tenantId: true },
    });
    if (!target) throw new NotFoundException('Usuario no encontrado');

    const activeAdminsInTenant =
      target.role === Role.ADMIN && target.tenantId
        ? await this.prisma.user.count({
            where: {
              tenantId: target.tenantId,
              role: Role.ADMIN,
              isActive: true,
              deletedAt: null,
            },
          })
        : 0;
    assertCanDeleteUser(currentUser, target, activeAdminsInTenant);

    // Contraseña al azar: aunque se reactivara por error, nadie conoce la clave
    const lockedPassword = await bcrypt.hash(
      randomBytes(32).toString('hex'),
      10,
    );

    const [, releasedChats, releasedTickets] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          isActive: false,
          email: deletedUserEmail(id),
          password: lockedPassword,
        },
      }),
      this.prisma.conversation.updateMany({
        where: {
          assignedUserId: id,
          status: ConversationStatus.AGENT_HANDLING,
        },
        data: {
          assignedUserId: null,
          status: ConversationStatus.WAITING_AGENT,
        },
      }),
      this.prisma.ticket.updateMany({
        where: {
          assignedTechnicianId: id,
          status: { notIn: CLOSED_TICKET_STATUSES },
        },
        data: { assignedTechnicianId: null },
      }),
      this.prisma.userPermission.deleteMany({ where: { userId: id } }),
    ]);

    if (target.tenantId) {
      await this.auditService.log({
        tenantId: target.tenantId,
        userId: currentUser.id,
        action: 'USER_DELETED',
        entity: 'User',
        entityId: id,
        payload: {
          userName: target.name,
          userEmail: target.email,
          role: target.role,
          releasedChats: releasedChats.count,
          releasedTickets: releasedTickets.count,
        },
      });
    }

    return {
      id,
      releasedChats: releasedChats.count,
      releasedTickets: releasedTickets.count,
    };
  }
}
