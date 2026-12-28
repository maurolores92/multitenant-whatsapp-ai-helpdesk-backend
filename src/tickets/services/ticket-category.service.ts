import { Injectable } from '@nestjs/common';
import { TicketCategory, TicketReason } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TicketsService } from '../tickets.service';

/** Pasa un ticket mal clasificado de Soporte Técnico a Insumos o al revés. Conserva el chat, las notas y el estado. */
@Injectable()
export class TicketCategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tickets: TicketsService,
    private readonly auditService: AuditService,
  ) {}

  async move(params: {
    tenantId: string;
    ticketId: string;
    from: TicketCategory;
    actorUserId: string;
  }) {
    const { tenantId, ticketId, from, actorUserId } = params;
    const ticket = await this.tickets.getTicketById(tenantId, ticketId, from);
    const to =
      from === TicketCategory.SUPPLIES
        ? TicketCategory.TECHNICAL_SUPPORT
        : TicketCategory.SUPPLIES;

    const moved = await this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        category: to,
        ...(to === TicketCategory.SUPPLIES
          ? { reason: TicketReason.TONER_SUPPLIES }
          : {}),
      },
      select: { id: true, category: true, reason: true },
    });
    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'TICKET_CATEGORY_CHANGED',
      entity: 'Ticket',
      entityId: ticketId,
      payload: { from, to, previousReason: ticket.reason },
    });

    return moved;
  }
}
