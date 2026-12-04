import { MessageDeliveryStatus } from '@prisma/client';
import {
  parseStatusUpdate,
  shouldApplyStatus,
  toDeliveryFields,
} from './message-delivery.mapper';

describe('message-delivery.mapper', () => {
  describe('toDeliveryFields', () => {
    it('debe marcar como enviado el mensaje que Meta aceptó', () => {
      const result = { status: 'SENT' as const, whatsappMessageId: 'wamid.1' };

      const fields = toDeliveryFields(result);

      expect(fields).toEqual({
        whatsappMessageId: 'wamid.1',
        deliveryStatus: 'SENT',
        deliveryError: null,
      });
    });

    it('debe registrar el fallo con su motivo y sin id de WhatsApp', () => {
      const result = { status: 'FAILED' as const, error: 'Número inválido' };

      const fields = toDeliveryFields(result);

      expect(fields).toEqual({
        deliveryStatus: 'FAILED',
        deliveryError: 'Número inválido',
      });
    });

    it('debe dejar sin estado los mensajes en modo simulado', () => {
      const result = {
        status: 'SIMULATED' as const,
        whatsappMessageId: 'sim_1',
      };

      const fields = toDeliveryFields(result);

      expect(fields.deliveryStatus).toBeNull();
    });
  });

  describe('parseStatusUpdate', () => {
    it('debe traducir un estado de lectura de Meta', () => {
      const raw = {
        id: 'wamid.1',
        status: 'read',
        recipient_id: '5491100000000',
      };

      const update = parseStatusUpdate(raw);

      expect(update).toEqual({
        whatsappMessageId: 'wamid.1',
        status: 'READ',
        error: null,
      });
    });

    it('debe tomar el detalle del error cuando el envío falló', () => {
      const raw = {
        id: 'wamid.2',
        status: 'failed',
        errors: [
          {
            code: 131047,
            title: 'Re-engagement message',
            error_data: { details: 'Pasaron más de 24 horas' },
          },
        ],
      };

      const update = parseStatusUpdate(raw);

      expect(update).toEqual({
        whatsappMessageId: 'wamid.2',
        status: 'FAILED',
        error: 'Pasaron más de 24 horas',
      });
    });

    it('debe ignorar estados desconocidos o sin id', () => {
      const unknown = { id: 'wamid.3', status: 'deleted' };
      const withoutId = { status: 'read' };

      const results = [
        parseStatusUpdate(unknown),
        parseStatusUpdate(withoutId),
      ];

      expect(results).toEqual([null, null]);
    });
  });

  describe('shouldApplyStatus', () => {
    it('debe avanzar de enviado a entregado y de entregado a leído', () => {
      const transitions = [
        shouldApplyStatus(
          MessageDeliveryStatus.SENT,
          MessageDeliveryStatus.DELIVERED,
        ),
        shouldApplyStatus(
          MessageDeliveryStatus.DELIVERED,
          MessageDeliveryStatus.READ,
        ),
      ];

      expect(transitions).toEqual([true, true]);
    });

    it('no debe retroceder si el estado de entregado llega después del de leído', () => {
      const apply = shouldApplyStatus(
        MessageDeliveryStatus.READ,
        MessageDeliveryStatus.DELIVERED,
      );

      expect(apply).toBe(false);
    });

    it('debe registrar un fallo solo si el mensaje no llegó al teléfono', () => {
      const transitions = [
        shouldApplyStatus(
          MessageDeliveryStatus.SENT,
          MessageDeliveryStatus.FAILED,
        ),
        shouldApplyStatus(
          MessageDeliveryStatus.DELIVERED,
          MessageDeliveryStatus.FAILED,
        ),
      ];

      expect(transitions).toEqual([true, false]);
    });

    it('debe aplicar cualquier estado a un mensaje sin estado previo', () => {
      const apply = shouldApplyStatus(null, MessageDeliveryStatus.READ);

      expect(apply).toBe(true);
    });
  });
});
