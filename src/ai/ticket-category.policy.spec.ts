import { TicketCategory, TicketReason } from '@prisma/client';
import {
  equipmentRequiresSuppliesPurchase,
  resolveTicketCategory,
} from './ticket-category.policy';

describe('ticket-category.policy', () => {
  describe('equipmentRequiresSuppliesPurchase', () => {
    it('devuelve false si el equipo incluye tóner (Full Service)', () => {
      expect(
        equipmentRequiresSuppliesPurchase({
          machineType: 'Full Service',
          hasContract: true,
          includeToner: true,
        }),
      ).toBe(false);
    });

    it('devuelve true para equipos TyM 1 y TyM 2', () => {
      expect(
        equipmentRequiresSuppliesPurchase({
          machineType: 'TyM 1',
          includeToner: false,
        }),
      ).toBe(true);
      expect(
        equipmentRequiresSuppliesPurchase({
          machineType: 'TyM 2',
          includeToner: null,
        }),
      ).toBe(true);
    });

    it('devuelve true si includeToner es false o hasContract es false', () => {
      expect(equipmentRequiresSuppliesPurchase({ includeToner: false })).toBe(
        true,
      );
      expect(equipmentRequiresSuppliesPurchase({ hasContract: false })).toBe(
        true,
      );
    });
  });

  describe('resolveTicketCategory', () => {
    it('envía a SUPPLIES un pedido de insumo de cliente no registrado', () => {
      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.TONER_SUPPLIES,
          equipment: null,
          isUnregisteredCustomer: true,
        }),
      ).toBe(TicketCategory.SUPPLIES);
    });

    it('envía a SUPPLIES un pedido de insumo de equipo TyM 1 o TyM 2', () => {
      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.TONER_SUPPLIES,
          equipment: {
            specifications: { machineType: 'TyM 1', includeToner: false },
          },
          isUnregisteredCustomer: false,
        }),
      ).toBe(TicketCategory.SUPPLIES);
    });

    it('mantiene en TECHNICAL_SUPPORT un pedido de tóner de equipo Full Service con includeToner=true aunque la IA pida SUPPLIES', () => {
      expect(
        resolveTicketCategory({
          aiRequestedCategory: TicketCategory.SUPPLIES,
          ticketReason: TicketReason.TONER_SUPPLIES,
          equipment: {
            specifications: {
              machineType: 'Full Service',
              hasContract: true,
              includeToner: true,
            },
          },
          isUnregisteredCustomer: false,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });

    it('mantiene en TECHNICAL_SUPPORT una falla mecánica aunque el cliente sea TyM o no registrado', () => {
      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.MECHANICAL_FAILURE,
          equipment: {
            specifications: { machineType: 'TyM 2', includeToner: false },
          },
          isUnregisteredCustomer: false,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);

      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.ELECTRICAL_ERROR,
          equipment: null,
          isUnregisteredCustomer: true,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });
  });
});
