import { resolveCollectionsContact } from './collections-contact.resolver';

const buildPrisma = (accounts: unknown[], syncedStates = 1) => ({
  collectionAccount: { findMany: jest.fn().mockResolvedValue(accounts) },
  collectionSyncState: { count: jest.fn().mockResolvedValue(syncedStates) },
  collectionVisit: { findFirst: jest.fn().mockResolvedValue(null) },
});

const account = {
  company: 'HC',
  clientCode: 'C0101',
  businessName: 'Distribuidora del Sur SRL',
  tradeName: null,
  cuit: null,
  phone: null,
  email: null,
  balance: 100,
  pendingTotal: 100,
  oldestDueAt: null,
  syncedAt: new Date('2026-12-29T03:30:00.000Z'),
  invoices: [],
};

describe('resolveCollectionsContact', () => {
  it('sin código de cliente el contacto no está identificado', async () => {
    const prisma = buildPrisma([account]);

    await expect(
      resolveCollectionsContact(prisma as never, 'tenant-1', {
        clientCode: null,
        name: 'Juan',
      }),
    ).resolves.toEqual({ kind: 'unidentified' });
    expect(prisma.collectionAccount.findMany).not.toHaveBeenCalled();
  });

  it('busca el estado de cuenta solo dentro de la empresa, por el código sin espacios', async () => {
    const prisma = buildPrisma([account]);

    const contact = await resolveCollectionsContact(
      prisma as never,
      'tenant-1',
      { clientCode: ' C01 01 ', name: 'Juan' },
    );

    expect(contact.kind).toBe('identified');
    expect(prisma.collectionAccount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', clientCode: 'C0101' },
      }),
    );
  });

  it('sin deuda solo lo afirma si hubo una sincronización correcta', async () => {
    await expect(
      resolveCollectionsContact(buildPrisma([], 1) as never, 'tenant-1', {
        clientCode: 'C9',
        name: 'Papelera SA',
      }),
    ).resolves.toEqual({ kind: 'no-debt', businessName: 'Papelera SA' });

    await expect(
      resolveCollectionsContact(buildPrisma([], 0) as never, 'tenant-1', {
        clientCode: 'C9',
        name: 'Papelera SA',
      }),
    ).resolves.toEqual({ kind: 'unavailable' });
  });
});
