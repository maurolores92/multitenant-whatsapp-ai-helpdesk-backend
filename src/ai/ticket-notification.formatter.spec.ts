import { ServiceType } from '@prisma/client';
import { buildTicketCreatedTitle } from './ticket-notification.formatter';

describe('buildTicketCreatedTitle', () => {
  it('debe indicar Cliente No Registrado cuando el cliente no está en el ERP', () => {
    const params = {
      ticketId: 'abc-12ef',
      serviceType: ServiceType.ONSITE_PHYSICAL,
      isUnregisteredCustomer: true,
    };

    const title = buildTicketCreatedTitle(params);

    expect(title).toBe(
      'Ticket #12EF – Cliente No Registrado creado por IA (Visita Presencial en Local)',
    );
  });

  it('no debe marcar a los clientes registrados en el ERP', () => {
    const params = {
      ticketId: 'abc-12ef',
      serviceType: ServiceType.REMOTE_WHATSAPP,
      isUnregisteredCustomer: false,
    };

    const title = buildTicketCreatedTitle(params);

    expect(title).toBe(
      'Ticket #12EF creado por IA (Soporte Remoto por WhatsApp)',
    );
  });
});
