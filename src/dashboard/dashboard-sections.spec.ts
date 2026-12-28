import { PrismaService } from '../prisma/prisma.service';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { TechnicalDashboardService } from './technical/technical-dashboard.service';
import { AccountingDashboardService } from './accounting/accounting-dashboard.service';

/** Prisma simulado: cualquier consulta devuelve datos vacíos. */
const emptyPrisma = () => {
  const model = {
    count: jest.fn().mockResolvedValue(0),
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(null),
    groupBy: jest.fn().mockResolvedValue([]),
  };
  return {
    conversation: model,
    ticket: model,
    whatsAppAgent: model,
    accountingClient: model,
    accountingOutreachConfig: model,
    accountingCounterReading: model,
    vipContact: model,
  } as unknown as PrismaService;
};

describe('Secciones de los dashboards por permiso', () => {
  it('debe ocultar en Soporte Técnico los tickets y las líneas a un operador que solo tiene chats', async () => {
    const service = new TechnicalDashboardService(emptyPrisma());
    const operator = {
      role: 'OPERATOR',
      permissions: [PERMISSIONS.READ_CHATS],
    };

    const result = await service.getSummary('tenant-1', operator);

    expect(result.chats).not.toBeNull();
    expect(result.tickets).toBeNull();
    expect(result.lines).toBeNull();
  });

  it('debe mostrar en Contadores solo la campaña a quien tiene Clientes Contadores', async () => {
    const service = new AccountingDashboardService(emptyPrisma());
    const operator = {
      role: 'OPERATOR',
      permissions: [PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS],
    };

    const result = await service.getSummary('tenant-1', operator);

    expect(result.campaign).not.toBeNull();
    expect(result.chats).toBeNull();
    expect(result.lines).toBeNull();
  });

  it('debe mostrar todas las secciones al administrador', async () => {
    const service = new AccountingDashboardService(emptyPrisma());
    const admin = { role: 'SUPER_ADMIN', permissions: [] };

    const result = await service.getSummary('tenant-1', admin);

    expect(result.campaign).not.toBeNull();
    expect(result.chats).not.toBeNull();
    expect(result.lines).not.toBeNull();
  });
});
