import { NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ErpCustomersService } from './erp-customers.service';

describe('ErpCustomersService.updateCoverageOverride', () => {
  const equipmentRow = {
    id: 'eq-1',
    name: 'HP LASERJET M501 (Int. 4054)',
    brand: 'HP',
    model: 'M501',
    serialNumber: 'PHC5R11466',
    status: 'ACTIVE',
    specifications: null,
    snapshot: null,
    coverageOverride: null,
  };

  const build = (found: object | null = equipmentRow) => {
    const equipment = {
      findFirst: jest.fn().mockResolvedValue(found),
      findFirstOrThrow: jest.fn().mockResolvedValue(equipmentRow),
    };
    const equipmentCoverageOverride = {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const audit = { log: jest.fn() };
    const service = new ErpCustomersService(
      { equipment, equipmentCoverageOverride } as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { service, equipment, equipmentCoverageOverride, audit };
  };

  it('no deja tocar un equipo de otra empresa', async () => {
    const { service, equipment, equipmentCoverageOverride } = build(null);

    await expect(
      service.updateCoverageOverride(
        't1',
        'eq-otra',
        { includesToner: true },
        'u1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(equipment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'eq-otra', tenantId: 't1' } }),
    );
    expect(equipmentCoverageOverride.upsert).not.toHaveBeenCalled();
  });

  it('guarda la excepción y la registra en la auditoría', async () => {
    const { service, equipmentCoverageOverride, audit } = build();

    await service.updateCoverageOverride(
      't1',
      'eq-1',
      { includesToner: false, note: '  Tóner aparte por acuerdo  ' },
      'u1',
    );

    const [upsertArgs] = equipmentCoverageOverride.upsert.mock.calls[0] as [
      { create: Record<string, unknown> },
    ];
    expect(upsertArgs.create).toMatchObject({
      tenantId: 't1',
      equipmentId: 'eq-1',
      includesTechnicalService: null,
      includesParts: null,
      includesToner: false,
      note: 'Tóner aparte por acuerdo',
      updatedById: 'u1',
    });
    const [auditArgs] = audit.log.mock.calls[0] as [Record<string, unknown>];
    expect(auditArgs).toMatchObject({
      tenantId: 't1',
      userId: 'u1',
      action: 'EQUIPMENT_COVERAGE_OVERRIDE_UPDATED',
      entityId: 'eq-1',
    });
  });

  it('con los tres ítems según el ERP borra la excepción', async () => {
    const { service, equipmentCoverageOverride, audit } = build();

    await service.updateCoverageOverride(
      't1',
      'eq-1',
      {
        includesTechnicalService: null,
        includesParts: null,
        includesToner: null,
      },
      'u1',
    );

    expect(equipmentCoverageOverride.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 't1', equipmentId: 'eq-1' },
    });
    expect(equipmentCoverageOverride.upsert).not.toHaveBeenCalled();
    const [auditArgs] = audit.log.mock.calls[0] as [Record<string, unknown>];
    expect(auditArgs.action).toBe('EQUIPMENT_COVERAGE_OVERRIDE_REMOVED');
  });
});

describe('ErpCustomersService.list', () => {
  const build = () => {
    const customer = {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    };
    const erpIntegration = { findUnique: jest.fn().mockResolvedValue(null) };
    const service = new ErpCustomersService(
      { customer, erpIntegration } as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
    );
    const whereOf = () =>
      (
        customer.findMany.mock.calls[0] as [{ where: Record<string, unknown> }]
      )[0].where;
    return { service, whereOf };
  };

  it('por defecto lista solo los clientes del ERP que tienen equipos', async () => {
    const { service, whereOf } = build();

    await service.list('t1', { origin: 'erp' });

    expect(whereOf()).toMatchObject({
      tenantId: 't1',
      externalCode: { not: null },
      AND: [expect.objectContaining({ OR: expect.any(Array) as unknown })],
    });
    expect(whereOf()).not.toHaveProperty('NOT');
  });

  it('"Sin contrato" lista solo los que ya no tienen equipos e ignora el tipo', async () => {
    const { service, whereOf } = build();

    await service.list('t1', {
      origin: 'erp',
      equipment: 'without',
      contractType: 'CLIENTE ABONADO 1',
    });

    expect(whereOf()).toHaveProperty('NOT');
    expect(whereOf()).not.toHaveProperty('AND');
    expect(whereOf()).not.toHaveProperty('machineSnapshots');
  });

  it('a los contactos de WhatsApp no les pide equipos', async () => {
    const { service, whereOf } = build();

    await service.list('t1', { origin: 'whatsapp' });

    expect(whereOf()).toMatchObject({ externalCode: null });
    expect(whereOf()).not.toHaveProperty('AND');
    expect(whereOf()).not.toHaveProperty('NOT');
  });
});
