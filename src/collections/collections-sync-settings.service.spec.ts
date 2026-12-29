import { CollectionsSyncSettingsService } from './collections-sync-settings.service';

const buildService = () => {
  const prisma = {
    collectionSyncSettings: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest
        .fn()
        .mockResolvedValue({ autoSyncEnabled: true, syncTime: '06:00' }),
    },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new CollectionsSyncSettingsService(
    prisma as never,
    audit as never,
  );
  return { service, prisma, audit };
};

describe('CollectionsSyncSettingsService', () => {
  it('sin configuración guardada devuelve la predeterminada (activa a las 00:30)', async () => {
    const { service, prisma } = buildService();

    await expect(service.get('tenant-1')).resolves.toEqual({
      autoSyncEnabled: true,
      syncTime: '00:30',
    });
    expect(prisma.collectionSyncSettings.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 'tenant-1' } }),
    );
  });

  it('guarda solo lo enviado, de la empresa indicada, y lo audita', async () => {
    const { service, prisma, audit } = buildService();

    await service.update('tenant-1', { syncTime: '06:00' }, 'user-1');

    expect(prisma.collectionSyncSettings.upsert).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1' },
      create: {
        tenantId: 'tenant-1',
        autoSyncEnabled: true,
        syncTime: '06:00',
      },
      update: { syncTime: '06:00' },
      select: { autoSyncEnabled: true, syncTime: true },
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'user-1',
        action: 'COLLECTIONS_SYNC_SETTINGS_UPDATED',
      }),
    );
  });
});
