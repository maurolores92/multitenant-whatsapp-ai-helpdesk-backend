import { ErpContractKind } from '@prisma/client';
import {
  mapErpMachineSnapshot,
  mapErpMachineToEquipment,
} from './erp-machine-snapshot.mapper';

describe('mapErpMachineSnapshot', () => {
  const row = {
    machineId: 7,
    code: '4512',
    serialNumber: 'ABC123',
    brand: 'Ricoh',
    model: 'MP 301',
    status: 'ACTIVE',
    client: { codClient: '000123' },
    contractType: {
      name: 'CLIENTE ABONADO 1',
      slug: 'cliente-abonado-1',
      kind: 'SUBSCRIBER',
    },
    coverage: { technicalService: true, parts: false, toner: true },
    contracts: [
      { id: 2, status: 'ACTIVE', isColor: true, fixedCopies: 500 },
      { id: 1, status: 'ACTIVE', isColor: false, fixedCopies: 3000 },
    ],
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  it('normaliza equipo, contrato y cobertura', () => {
    expect(mapErpMachineSnapshot(row)).toMatchObject({
      erpMachineId: 7,
      codClient: '000123',
      internalCode: '4512',
      contractKind: ErpContractKind.SUBSCRIBER,
      includesTechnicalService: true,
      includesParts: false,
      includesToner: true,
      contractStatus: 'ACTIVE',
      fixedCopies: 3000, // el contrato de blanco y negro antes que el de color
    });
  });

  it('un alquilado incluye todo aunque el ERP no lo marque', () => {
    const rental = mapErpMachineSnapshot({
      ...row,
      contractType: {
        name: 'CLIENTE ALQUILADO 1',
        slug: 'cliente-alquilado-1',
      },
      coverage: { technicalService: false, parts: false, toner: false },
    });
    expect(rental).toMatchObject({
      includesTechnicalService: true,
      includesParts: true,
      includesToner: true,
    });
  });

  it('toma la clase RENTAL del ERP y reconoce al alquilado que llega como OTHER', () => {
    expect(
      mapErpMachineSnapshot({
        ...row,
        contractType: {
          name: 'Alquilado 2',
          slug: 'alquilado-2',
          kind: 'RENTAL',
        },
      })?.contractKind,
    ).toBe(ErpContractKind.RENTAL);
    expect(
      mapErpMachineSnapshot({
        ...row,
        contractType: {
          name: 'Alquilado 1',
          slug: 'alquilado-1',
          kind: 'OTHER',
        },
      })?.contractKind,
    ).toBe(ErpContractKind.RENTAL);
  });

  it('un tipo de facturación "ALQUILER" no es un alquilado', () => {
    expect(
      mapErpMachineSnapshot({
        ...row,
        contractType: { name: 'ALQUILER', slug: 'alquiler', kind: 'OTHER' },
      })?.contractKind,
    ).toBe(ErpContractKind.OTHER);
  });

  it('deduce TyM del tipo si el ERP no informa kind', () => {
    expect(
      mapErpMachineSnapshot({
        ...row,
        contractType: { name: 'CLIENTE TYM 2', slug: 'cliente-tym-2' },
      })?.contractKind,
    ).toBe(ErpContractKind.TYM);
  });

  it('prioriza un contrato activo sobre uno suspendido', () => {
    const mapped = mapErpMachineSnapshot({
      ...row,
      contracts: [
        { id: 1, status: 'SUSPENDED', isColor: false, fixedCopies: 1000 },
        { id: 2, status: 'ACTIVE', isColor: true, fixedCopies: 200 },
      ],
    });
    expect(mapped).toMatchObject({
      contractStatus: 'ACTIVE',
      fixedCopies: 200,
    });
  });

  it('descarta filas sin ID de máquina', () => {
    expect(mapErpMachineSnapshot({ ...row, machineId: null })).toBeNull();
  });

  describe('mapErpMachineToEquipment', () => {
    it('arma el equipo local con el mismo formato que usaba /machines', () => {
      expect(
        mapErpMachineToEquipment({
          ...row,
          address: 'Colón 100',
          client: { codClient: '000123', name: 'Acme' },
        }),
      ).toMatchObject({
        externalCode: '7',
        clientCode: '000123',
        name: 'Ricoh MP 301 (Int. 4512)',
        status: 'ACTIVE',
        specifications: {
          erpId: 7,
          internalCode: '4512',
          machineType: 'CLIENTE ABONADO 1',
          includeToner: true,
          includeParts: false,
          address: 'Colón 100',
        },
        embeddedClient: { codClient: '000123', name: 'Acme' },
      });
    });

    it('da de baja el equipo inactivo y descarta el que no tiene cliente', () => {
      expect(
        mapErpMachineToEquipment({ ...row, status: 'INACTIVE' })?.status,
      ).toBe('DECOMMISSIONED');
      expect(mapErpMachineToEquipment({ ...row, client: null })).toBeNull();
    });
  });
});
