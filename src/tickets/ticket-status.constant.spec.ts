import { TicketStatus } from '@prisma/client';
import {
  CLOSED_TICKET_STATUSES,
  RESOLVED_TICKET_STATUSES,
  resolvedAtChange,
  statusWithServiceOrder,
} from './ticket-status.constant';

describe('ticket-status.constant', () => {
  it('Atendida cierra el caso en WhatsApp IA y cuenta como resuelta', () => {
    expect(CLOSED_TICKET_STATUSES).toContain(TicketStatus.ATTENDED);
    expect(RESOLVED_TICKET_STATUSES).toEqual([
      TicketStatus.ATTENDED,
      TicketStatus.RESOLVED,
    ]);
  });

  describe('statusWithServiceOrder', () => {
    const open = { status: TicketStatus.OPEN, serviceOrderNumber: null };

    it('al cargar la primera orden pasa a Atendida, aunque se pida otro estado', () => {
      expect(statusWithServiceOrder(open, '4521')).toBe(TicketStatus.ATTENDED);
      expect(
        statusWithServiceOrder(open, '4521', TicketStatus.IN_PROGRESS),
      ).toBe(TicketStatus.ATTENDED);
      expect(
        statusWithServiceOrder(
          { status: TicketStatus.SCHEDULED_VISIT, serviceOrderNumber: '' },
          '4521',
        ),
      ).toBe(TicketStatus.ATTENDED);
    });

    it('un ticket cancelado (o que se cancela) no cambia', () => {
      expect(
        statusWithServiceOrder(
          { status: TicketStatus.CANCELLED, serviceOrderNumber: null },
          '4521',
        ),
      ).toBeUndefined();
      expect(statusWithServiceOrder(open, '4521', TicketStatus.CANCELLED)).toBe(
        TicketStatus.CANCELLED,
      );
    });

    it('si ya tenía orden o no se carga ninguna, manda el estado pedido', () => {
      const withOrder = {
        status: TicketStatus.ATTENDED,
        serviceOrderNumber: '4521',
      };
      expect(
        statusWithServiceOrder(withOrder, '4522', TicketStatus.IN_PROGRESS),
      ).toBe(TicketStatus.IN_PROGRESS);
      expect(statusWithServiceOrder(open, '  ')).toBeUndefined();
      expect(
        statusWithServiceOrder(open, undefined, TicketStatus.WORKSHOP),
      ).toBe(TicketStatus.WORKSHOP);
    });
  });

  describe('resolvedAtChange', () => {
    it('Atendida y Resuelta registran la fecha; reabrir la borra', () => {
      expect(
        resolvedAtChange(TicketStatus.OPEN, TicketStatus.ATTENDED).resolvedAt,
      ).toBeInstanceOf(Date);
      expect(
        resolvedAtChange(TicketStatus.OPEN, TicketStatus.RESOLVED).resolvedAt,
      ).toBeInstanceOf(Date);
      expect(
        resolvedAtChange(TicketStatus.ATTENDED, TicketStatus.IN_PROGRESS),
      ).toEqual({ resolvedAt: null });
    });

    it('pasar de Atendida a Resuelta conserva la fecha original', () => {
      expect(
        resolvedAtChange(TicketStatus.ATTENDED, TicketStatus.RESOLVED),
      ).toEqual({});
      expect(resolvedAtChange(TicketStatus.OPEN, TicketStatus.OPEN)).toEqual(
        {},
      );
      expect(resolvedAtChange(TicketStatus.OPEN)).toEqual({});
    });
  });
});
