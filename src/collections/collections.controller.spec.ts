import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AgentArea } from '@prisma/client';
import { AreaGuard } from '../auth/guards/area.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AREA_KEY } from '../auth/decorators/require-area.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { CollectionsController } from './collections.controller';
import { CollectionsDebtorsService } from './collections-debtors.service';

describe('CollectionsController', () => {
  it('exige sesión, el módulo Cobranzas y el permiso del listado', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      CollectionsController,
    ) as unknown[];
    expect(guards).toEqual([JwtAuthGuard, PermissionsGuard, AreaGuard]);

    expect(Reflect.getMetadata(AREA_KEY, CollectionsController)).toBe(
      AgentArea.COLLECTIONS,
    );

    const handler = Object.getOwnPropertyDescriptor(
      CollectionsController.prototype,
      'listDebtors',
    )?.value as object;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
      PERMISSIONS.VIEW_COLLECTIONS_DEBTORS,
    ]);
  });

  it('el listado arranca vacío hasta sincronizar los estados de cuenta', async () => {
    const controller = new CollectionsController(
      new CollectionsDebtorsService(),
    );

    await expect(controller.listDebtors('tenant-1')).resolves.toEqual({
      items: [],
      total: 0,
      syncedAt: null,
    });
  });
});
