import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AgentArea } from '@prisma/client';
import { AreaGuard } from '../auth/guards/area.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PERMISSIONS } from '../auth/constants/permissions.constant';
import { AREA_KEY } from '../auth/decorators/require-area.decorator';
import { PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { CollectionVisitsController } from './collection-visits.controller';

describe('CollectionVisitsController', () => {
  it('exige sesión, el módulo Cobranzas y el permiso de la agenda', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, CollectionVisitsController),
    ).toEqual([JwtAuthGuard, PermissionsGuard, AreaGuard]);
    expect(Reflect.getMetadata(AREA_KEY, CollectionVisitsController)).toBe(
      AgentArea.COLLECTIONS,
    );
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, CollectionVisitsController),
    ).toEqual([PERMISSIONS.MANAGE_COLLECTION_VISITS]);
  });

  it('lista y actualiza siempre dentro de la empresa de la sesión', async () => {
    const visits = {
      list: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ id: 'visit-1' }),
    };
    const controller = new CollectionVisitsController(visits as never);

    await controller.list('tenant-1');
    await controller.update('tenant-1', 'user-1', 'visit-1', {
      status: 'CANCELLED',
    });

    expect(visits.list).toHaveBeenCalledWith('tenant-1');
    expect(visits.update).toHaveBeenCalledWith(
      'tenant-1',
      'visit-1',
      { status: 'CANCELLED' },
      'user-1',
    );
  });
});
