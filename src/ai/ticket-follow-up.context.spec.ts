import { TicketStatus } from '@prisma/client';
import {
  buildFollowUpContext,
  FollowUpTicket,
} from './ticket-follow-up.context';

describe('buildFollowUpContext', () => {
  const ticket: FollowUpTicket = {
    id: 'ticket-1',
    title: 'Atasco de papel',
    status: TicketStatus.SCHEDULED_VISIT,
    serviceOrderNumber: '50824',
    scheduledDate: new Date('2026-12-23T00:00:00.000Z'),
    reportedEquipment: null,
    equipment: { name: 'Ricoh MP 301' },
  };

  it('informa estado, orden y día de visita sin correrlo por huso horario', () => {
    const context = buildFollowUpContext([ticket]);

    expect(context).toContain('existingTicketId="ticket-1"');
    expect(context).toContain('visita técnica programada');
    expect(context).toContain('50824');
    expect(context).toContain('23/12/2026');
  });

  it('aclara lo que todavía no está cargado', () => {
    const context = buildFollowUpContext([
      { ...ticket, serviceOrderNumber: null, scheduledDate: null },
    ]);

    expect(context).toContain('todavía no generada');
    expect(context).toContain('sin fecha cargada');
  });

  it('no ofrece un caso cerrado como ticket para agregar notas', () => {
    const context = buildFollowUpContext([
      { ...ticket, status: TicketStatus.RESOLVED },
    ]);

    expect(context).toContain('CASO CERRADO');
    expect(context).not.toContain('existingTicketId');
  });

  it('queda vacío sin casos', () => {
    expect(buildFollowUpContext([])).toBe('');
  });
});
