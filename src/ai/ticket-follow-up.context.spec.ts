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
    reportedEquipment: null,
    equipment: { name: 'Ricoh MP 301' },
  };

  it('informa estado y N° de orden, nunca la fecha de visita', () => {
    const context = buildFollowUpContext([ticket]);

    expect(context).toContain('existingTicketId="ticket-1"');
    expect(context).toContain('visita técnica programada');
    expect(context).toContain('50824');
    expect(context).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it('aclara lo que todavía no está cargado', () => {
    const context = buildFollowUpContext([
      { ...ticket, serviceOrderNumber: null },
    ]);

    expect(context).toContain('todavía no generada');
  });

  it('no ofrece un caso cerrado como ticket para agregar notas', () => {
    const context = buildFollowUpContext([
      { ...ticket, status: TicketStatus.RESOLVED },
    ]);

    expect(context).toContain('CASO CERRADO');
    expect(context).not.toContain('existingTicketId');
  });

  it('un caso Atendido figura como derivado con su orden, nunca como resuelto', () => {
    const context = buildFollowUpContext([
      { ...ticket, status: TicketStatus.ATTENDED },
    ]);

    expect(context).toContain('CASO DERIVADO AL EQUIPO TÉCNICO');
    expect(context).toContain('NO está resuelto');
    expect(context).toContain('50824');
    expect(context).not.toContain('existingTicketId');
  });

  it('queda vacío sin casos', () => {
    expect(buildFollowUpContext([])).toBe('');
  });
});
