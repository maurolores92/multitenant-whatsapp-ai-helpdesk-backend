import { ErpContractKind, TicketCategory, TicketReason } from '@prisma/client';
import {
  EquipmentCoverage,
  coverageFromEquipmentSpecs,
  coverageIncludes,
  isRentalContract,
  resolveEffectiveCoverage,
  resolveTicketCategory,
} from './ticket-category.policy';

const fullService: EquipmentCoverage = {
  contractKind: ErpContractKind.SUBSCRIBER,
  includesToner: true,
  includesParts: true,
};
const subscriberPaysToner: EquipmentCoverage = {
  contractKind: ErpContractKind.SUBSCRIBER,
  includesToner: false,
  includesParts: true,
};
const tym: EquipmentCoverage = {
  contractKind: ErpContractKind.TYM,
  includesToner: true, // aunque el dato venga mal, un TyM nunca incluye insumos
  includesParts: false,
};

describe('ticket-category.policy', () => {
  describe('coverageIncludes', () => {
    it('un TyM nunca incluye tóner ni repuestos', () => {
      expect(coverageIncludes(tym, 'TONER')).toBe(false);
      expect(coverageIncludes(tym, 'PARTS')).toBe(false);
    });

    it('un Abonado incluye lo que marca el ERP', () => {
      expect(coverageIncludes(subscriberPaysToner, 'TONER')).toBe(false);
      expect(coverageIncludes(subscriberPaysToner, 'PARTS')).toBe(true);
    });

    it('devuelve null sin datos', () => {
      expect(coverageIncludes(null, 'TONER')).toBeNull();
    });
  });

  describe('isRentalContract', () => {
    it('reconoce los alquilados por nombre o código del tipo de contrato', () => {
      expect(isRentalContract('CLIENTE ALQUILADO 1')).toBe(true);
      expect(isRentalContract(null, 'cliente-alquilado-2')).toBe(true);
      expect(isRentalContract('CLIENTE ABONADO 1', 'cliente-tym-1')).toBe(
        false,
      );
      expect(isRentalContract(null, undefined)).toBe(false);
    });

    it('marca como alquilado el equipo cuyo tipo de máquina lo dice', () => {
      expect(
        coverageFromEquipmentSpecs({
          machineType: 'CLIENTE ALQUILADO 1',
          includeToner: false,
        })?.isRental,
      ).toBe(true);
    });
  });

  describe('coverageFromEquipmentSpecs', () => {
    it('deduce TyM y Abonado del nombre del tipo de máquina', () => {
      expect(
        coverageFromEquipmentSpecs({ machineType: 'CLIENTE TYM 1' })
          ?.contractKind,
      ).toBe(ErpContractKind.TYM);
      expect(
        coverageFromEquipmentSpecs({
          machineType: 'CLIENTE ABONADO 2',
          includeToner: true,
        }),
      ).toEqual({
        contractKind: ErpContractKind.SUBSCRIBER,
        includesToner: true,
        includesParts: null,
        isRental: false,
      });
    });
  });

  describe('resolveTicketCategory', () => {
    it('una falla siempre va a Soporte Técnico, aunque sea TyM y la IA pida Insumos', () => {
      expect(
        resolveTicketCategory({
          aiRequestedCategory: TicketCategory.SUPPLIES,
          ticketReason: TicketReason.MECHANICAL_FAILURE,
          equipmentCoverage: tym,
          hasIdentifiedEquipment: true,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });

    it('un pedido de insumo de un contacto no registrado va a Insumos', () => {
      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.TONER_SUPPLIES,
          isUnregisteredCustomer: true,
        }),
      ).toBe(TicketCategory.SUPPLIES);
    });

    it('un pedido de tóner de un TyM va a Insumos', () => {
      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.TONER_SUPPLIES,
          equipmentCoverage: tym,
          hasIdentifiedEquipment: true,
        }),
      ).toBe(TicketCategory.SUPPLIES);
    });

    it('un pedido de tóner de un Alquilado queda en Soporte Técnico aunque el ERP marque que no incluye tóner', () => {
      const rental: EquipmentCoverage = {
        contractKind: ErpContractKind.OTHER,
        includesToner: false,
        includesParts: false,
        isRental: true,
      };
      expect(coverageIncludes(rental, 'TONER')).toBe(true);
      expect(coverageIncludes(rental, 'PARTS')).toBe(true);
      expect(
        resolveTicketCategory({
          aiRequestedCategory: TicketCategory.SUPPLIES,
          ticketReason: TicketReason.TONER_SUPPLIES,
          requestedSupply: 'TONER',
          equipmentCoverage: rental,
          hasIdentifiedEquipment: true,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });

    it('un pedido de tóner de un Full Service queda en Soporte Técnico aunque la IA pida Insumos', () => {
      expect(
        resolveTicketCategory({
          aiRequestedCategory: TicketCategory.SUPPLIES,
          ticketReason: TicketReason.TONER_SUPPLIES,
          equipmentCoverage: fullService,
          hasIdentifiedEquipment: true,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });

    it('un Abonado que paga el tóner aparte va a Insumos por tóner y a Soporte Técnico por repuestos', () => {
      const base = {
        equipmentCoverage: subscriberPaysToner,
        hasIdentifiedEquipment: true,
      };
      expect(resolveTicketCategory({ ...base, requestedSupply: 'TONER' })).toBe(
        TicketCategory.SUPPLIES,
      );
      expect(resolveTicketCategory({ ...base, requestedSupply: 'PARTS' })).toBe(
        TicketCategory.TECHNICAL_SUPPORT,
      );
    });

    it('un equipo identificado sin datos de cobertura queda en Soporte Técnico', () => {
      expect(
        resolveTicketCategory({
          requestedSupply: 'TONER',
          equipmentCoverage: null,
          hasIdentifiedEquipment: true,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });

    describe('sin equipo identificado', () => {
      it('va a Insumos si ninguno de los equipos del cliente lo incluye', () => {
        expect(
          resolveTicketCategory({
            requestedSupply: 'TONER',
            customerCoverages: [tym, subscriberPaysToner],
          }),
        ).toBe(TicketCategory.SUPPLIES);
      });

      it('queda en Soporte Técnico si todos sus equipos son Full Service', () => {
        expect(
          resolveTicketCategory({
            requestedSupply: 'TONER',
            customerCoverages: [fullService, fullService],
          }),
        ).toBe(TicketCategory.TECHNICAL_SUPPORT);
      });

      it('queda en Soporte Técnico si el cliente mezcla contratos', () => {
        expect(
          resolveTicketCategory({
            requestedSupply: 'TONER',
            customerCoverages: [fullService, tym],
          }),
        ).toBe(TicketCategory.TECHNICAL_SUPPORT);
      });

      it('va a Insumos si el cliente registrado no tiene equipos', () => {
        expect(
          resolveTicketCategory({
            ticketReason: TicketReason.TONER_SUPPLIES,
            customerCoverages: [],
          }),
        ).toBe(TicketCategory.SUPPLIES);
      });
    });

    it('una consulta administrativa queda en Soporte Técnico', () => {
      expect(
        resolveTicketCategory({
          ticketReason: TicketReason.ADMINISTRATIVE,
          isUnregisteredCustomer: true,
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });
  });

  describe('excepciones cargadas en WhatsApp IA', () => {
    const tonerRequest = {
      ticketReason: TicketReason.TONER_SUPPLIES,
      requestedSupply: 'TONER' as const,
      hasIdentifiedEquipment: true,
    };

    it('un TyM con el tóner regalado queda en Soporte Técnico', () => {
      expect(
        resolveTicketCategory({
          ...tonerRequest,
          equipmentCoverage: {
            ...tym,
            override: {
              includesTechnicalService: null,
              includesParts: null,
              includesToner: true,
            },
          },
        }),
      ).toBe(TicketCategory.TECHNICAL_SUPPORT);
    });

    it('un Alquilado al que se le quitó el tóner va a Insumos', () => {
      expect(
        resolveTicketCategory({
          ...tonerRequest,
          equipmentCoverage: {
            contractKind: ErpContractKind.RENTAL,
            includesToner: true,
            includesParts: true,
            override: {
              includesTechnicalService: null,
              includesParts: null,
              includesToner: false,
            },
          },
        }),
      ).toBe(TicketCategory.SUPPLIES);
    });

    it('un ítem sin excepción sigue lo que dice el ERP', () => {
      const coverage: EquipmentCoverage = {
        ...subscriberPaysToner,
        override: {
          includesTechnicalService: null,
          includesParts: false,
          includesToner: null,
        },
      };
      expect(coverageIncludes(coverage, 'TONER')).toBe(false);
      expect(coverageIncludes(coverage, 'PARTS')).toBe(false);
    });
  });

  describe('resolveEffectiveCoverage', () => {
    const erp = {
      includesTechnicalService: false,
      includesParts: false,
      includesToner: false,
    };

    it('un alquilado incluye todo y un TyM nada, diga lo que diga el ERP', () => {
      expect(
        resolveEffectiveCoverage({
          ...erp,
          contractKind: ErpContractKind.RENTAL,
        }),
      ).toEqual({
        technicalService: true,
        parts: true,
        toner: true,
        hasOverride: false,
      });
      expect(
        resolveEffectiveCoverage({
          contractKind: ErpContractKind.TYM,
          includesTechnicalService: true,
          includesParts: true,
          includesToner: true,
        }),
      ).toEqual({
        technicalService: false,
        parts: false,
        toner: false,
        hasOverride: false,
      });
    });

    it('la excepción manda y se marca', () => {
      expect(
        resolveEffectiveCoverage(
          { ...erp, contractKind: ErpContractKind.SUBSCRIBER },
          {
            includesTechnicalService: null,
            includesParts: true,
            includesToner: null,
          },
        ),
      ).toEqual({
        technicalService: false,
        parts: true,
        toner: false,
        hasOverride: true,
      });
    });
  });
});
