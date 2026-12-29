import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AgentArea, Role } from '@prisma/client';
import { AreaGuard } from '../auth/guards/area.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AREA_KEY } from '../auth/decorators/require-area.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { CollectionsSyncController } from './collections-sync.controller';

const buildController = () => {
  const debtors = {
    syncStatus: jest.fn().mockResolvedValue([{ company: 'HC' }]),
  };
  const sync = {
    syncTenant: jest
      .fn()
      .mockResolvedValue([{ company: 'HC', ok: true, accounts: 2 }]),
    isRunning: jest.fn().mockReturnValue(false),
  };
  return {
    controller: new CollectionsSyncController(debtors as never, sync as never),
    sync,
  };
};

const admin = { id: 'user-1', role: Role.ADMIN, tenantId: 'tenant-1' };

describe('CollectionsSyncController', () => {
  it('exige sesión, el módulo Cobranzas y el permiso de sincronizar', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, CollectionsSyncController),
    ).toEqual([JwtAuthGuard, PermissionsGuard, AreaGuard]);
    expect(Reflect.getMetadata(AREA_KEY, CollectionsSyncController)).toBe(
      AgentArea.COLLECTIONS,
    );
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, CollectionsSyncController),
    ).toEqual([PERMISSIONS.MANAGE_COLLECTIONS_SYNC]);
  });

  it('sincroniza la empresa propia con el usuario que la pidió', async () => {
    const { controller, sync } = buildController();

    await expect(controller.run('tenant-1', admin)).resolves.toEqual({
      results: [{ company: 'HC', ok: true, accounts: 2 }],
      companies: [{ company: 'HC' }],
    });
    expect(sync.syncTenant).toHaveBeenCalledWith('tenant-1', 'user-1');
  });

  it('no deja sincronizar otra empresa salvo al superadmin', async () => {
    const { controller, sync } = buildController();

    await expect(controller.run('tenant-2', admin)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      controller.getStatus('tenant-2', admin),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sync.syncTenant).not.toHaveBeenCalled();

    await controller.run('tenant-2', { ...admin, role: Role.SUPER_ADMIN });
    expect(sync.syncTenant).toHaveBeenCalledWith('tenant-2', 'user-1');
  });
});
