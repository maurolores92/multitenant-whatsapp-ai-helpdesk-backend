import { ErpContractKind, ErpMachineSnapshot } from '@prisma/client';
import {
  displayPhone,
  distinctContractKinds,
  distinctContractTypes,
  toEquipmentRow,
  toSnapshotOnlyRow,
} from './erp-customers.mapper';

const snapshot = (
  over: Partial<ErpMachineSnapshot> = {},
): ErpMachineSnapshot => ({
  id: 'snap-1',
  tenantId: 't1',
  erpMachineId: 7,
  equipmentId: null,
  customerId: 'c1',
  codClient: '000123',
  internalCode: '4512',
  serialNumber: 'ABC',
  brand: 'Ricoh',
  model: 'MP 301',
  machineStatus: 'ACTIVE',
  contractTypeName: 'CLIENTE ABONADO 1',
  contractTypeSlug: 'cliente-abonado-1',
  contractKind: ErpContractKind.SUBSCRIBER,
  includesTechnicalService: true,
  includesParts: false,
  includesToner: true,
  contractStatus: 'ACTIVE',
  fixedCopies: 3000,
  contracts: [
    {
      id: 1,
      status: 'ACTIVE',
      isColor: false,
      fixedCopies: 3000,
      contractTypeName: 'CLIENTE ABONADO 1',
    },
  ],
  erpUpdatedAt: null,
  syncedAt: new Date('2026-12-22T03:05:00Z'),
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

describe('erp-customers.mapper', () => {
  it('oculta los teléfonos que inventa el sync y el sufijo anti-duplicados', () => {
    expect(displayPhone('erp-sin-tel-000123')).toBeNull();
    expect(displayPhone('+5493515550000-000123')).toBe('+5493515550000');
    expect(displayPhone('+5493515550000')).toBe('+5493515550000');
  });

  it('une el equipo local con su contrato', () => {
    const row = toEquipmentRow({
      id: 'eq-1',
      name: 'Ricoh MP 301 (Int. 4512)',
      brand: 'Ricoh',
      model: 'MP 301',
      serialNumber: 'ABC',
      status: 'ACTIVE',
      specifications: { internalCode: '4512', address: 'Colón 100' },
      snapshot: snapshot(),
    });
    expect(row).toMatchObject({
      internalCode: '4512',
      address: 'Colón 100',
      contract: {
        contractKind: ErpContractKind.SUBSCRIBER,
        includesToner: true,
        contracts: [
          { id: 1, fixedCopies: 3000, contractTypeName: 'CLIENTE ABONADO 1' },
        ],
      },
    });
  });

  it('muestra el equipo sin contrato cuando no tiene snapshot', () => {
    expect(
      toEquipmentRow({
        id: 'eq-2',
        name: 'HP',
        brand: null,
        model: null,
        serialNumber: null,
        status: 'ACTIVE',
        specifications: null,
        snapshot: null,
      }).contract,
    ).toBeNull();
  });

  it('arma una fila con la máquina del snapshot sin equipo local', () => {
    expect(toSnapshotOnlyRow(snapshot())).toMatchObject({
      id: 'snap-1',
      name: 'Ricoh MP 301',
      internalCode: '4512',
    });
  });

  it('lista las clases de contrato sin repetir y en orden estable', () => {
    expect(
      distinctContractKinds([
        {
          contractKind: ErpContractKind.TYM,
          contractTypeName: 'CLIENTE TYM 1',
        },
        {
          contractKind: ErpContractKind.SUBSCRIBER,
          contractTypeName: 'CLIENTE ABONADO 1',
        },
        {
          contractKind: ErpContractKind.TYM,
          contractTypeName: 'CLIENTE TYM 2',
        },
      ]),
    ).toEqual([ErpContractKind.SUBSCRIBER, ErpContractKind.TYM]);
  });

  it('muestra como Alquilado al que el ERP todavía informa como otro tipo', () => {
    expect(
      distinctContractKinds([
        {
          contractKind: ErpContractKind.OTHER,
          contractTypeName: 'Alquilado 1',
        },
        { contractKind: ErpContractKind.OTHER, contractTypeName: 'Venta' },
      ]),
    ).toEqual([ErpContractKind.RENTAL, ErpContractKind.OTHER]);
  });
});

describe('distinctContractTypes', () => {
  it('lista cada tipo de contrato una vez, por nombre, sin los equipos sin tipo', () => {
    expect(
      distinctContractTypes([
        {
          contractTypeName: 'CLIENTE TYM 2',
          contractKind: ErpContractKind.TYM,
        },
        {
          contractTypeName: 'CLIENTE ABONADO 1',
          contractKind: ErpContractKind.SUBSCRIBER,
        },
        {
          contractTypeName: 'CLIENTE TYM 2',
          contractKind: ErpContractKind.TYM,
        },
        { contractTypeName: null, contractKind: ErpContractKind.OTHER },
      ]),
    ).toEqual([
      { name: 'CLIENTE ABONADO 1', kind: ErpContractKind.SUBSCRIBER },
      { name: 'CLIENTE TYM 2', kind: ErpContractKind.TYM },
    ]);
  });
});
