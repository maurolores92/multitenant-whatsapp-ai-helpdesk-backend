import { EquipmentStatus } from '@prisma/client';
import { ErpSyncService } from './erp-sync.service';

/** Baja de lo que el ERP dejó de enviar (solo envía clientes, equipos y problemas activos). */
describe('ErpSyncService.deactivateMissing', () => {
  const build = () => {
    const prisma = {
      customer: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      equipment: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
      problemType: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const eventsGateway = { emitToTenant: jest.fn(), server: null };
    const service = new ErpSyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      eventsGateway as never,
      {} as never,
    );
    const summary = {
      customersDeactivated: 0,
      equipmentsDeactivated: 0,
      problemsDeactivated: 0,
      errors: [] as string[],
    };
    const run = (received: Record<string, unknown>) =>
      (
        service as unknown as {
          deactivateMissing: (...args: unknown[]) => Promise<void>;
        }
      ).deactivateMissing('t1', received, summary);
    return { prisma, summary, run };
  };

  it('da de baja lo que no llegó, sin tocar lo creado en WhatsApp IA', async () => {
    const { prisma, summary, run } = build();
    await run({
      customersRaw: [{ codigoCliente: '000123' }],
      equipmentsRaw: [{ machineId: 7, client: { codClient: '000123' } }],
      problemsRaw: [{ id: 5, description: 'Atasco de papel' }],
      customerIdByCode: new Map([['000123', 'c1']]),
    });

    expect(prisma.customer.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 't1',
        externalCode: { not: null },
        isActive: true,
        id: { notIn: ['c1'] },
      },
      data: { isActive: false },
    });
    expect(prisma.equipment.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 't1',
        externalCode: { not: null, notIn: ['7'] },
        status: { not: EquipmentStatus.DECOMMISSIONED },
      },
      data: { status: EquipmentStatus.DECOMMISSIONED },
    });
    expect(prisma.problemType.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isActive: false } }),
    );
    expect(summary).toMatchObject({
      customersDeactivated: 2,
      equipmentsDeactivated: 3,
      problemsDeactivated: 1,
    });
  });

  it('con listas vacías (falla del ERP) no da de baja nada', async () => {
    const { prisma, run } = build();
    await run({
      customersRaw: [],
      equipmentsRaw: [],
      problemsRaw: [],
      customerIdByCode: new Map(),
    });

    expect(prisma.customer.updateMany).not.toHaveBeenCalled();
    expect(prisma.equipment.updateMany).not.toHaveBeenCalled();
    expect(prisma.problemType.updateMany).not.toHaveBeenCalled();
  });
});
