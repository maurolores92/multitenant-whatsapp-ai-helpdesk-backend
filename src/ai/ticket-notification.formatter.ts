import { ServiceType } from '@prisma/client';

const MODALITY_LABEL: Record<ServiceType, string> = {
  ONSITE_PHYSICAL: 'Visita Presencial en Local',
  REMOTE_WHATSAPP: 'Soporte Remoto por WhatsApp',
};

export const formatTicketCode = (ticketId: string) =>
  ticketId.slice(-4).toUpperCase();

/** Título del aviso de ticket creado por la IA; destaca si el cliente no está registrado en el ERP (TyM). */
export const buildTicketCreatedTitle = (params: {
  ticketId: string;
  serviceType: ServiceType;
  isUnregisteredCustomer: boolean;
}) => {
  const customerTag = params.isUnregisteredCustomer
    ? ' – Cliente No Registrado'
    : '';

  return `Ticket #${formatTicketCode(params.ticketId)}${customerTag} creado por IA (${MODALITY_LABEL[params.serviceType]})`;
};
