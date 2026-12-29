import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AgentArea } from '@prisma/client';
import { AreaGuard } from '../auth/guards/area.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AREA_KEY } from '../auth/decorators/require-area.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { CollectionsController } from './collections.controller';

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

  it('el detalle de un cliente exige el permiso del listado', () => {
    const detail = Object.getOwnPropertyDescriptor(
      CollectionsController.prototype,
      'getDebtor',
    )?.value as object;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, detail)).toEqual([
      PERMISSIONS.VIEW_COLLECTIONS_DEBTORS,
    ]);
  });
});
