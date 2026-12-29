import { Module } from '@nestjs/common';
import { ErpSyncModule } from '../erp-sync/erp-sync.module';
import { CollectionsController } from './collections.controller';
import { CollectionsSyncController } from './collections-sync.controller';
import { CollectionsDebtorsService } from './collections-debtors.service';
import { CollectionsSyncService } from './collections-sync.service';
import { CollectionsSyncSettingsService } from './collections-sync-settings.service';
import { CollectionVisitsController } from './collection-visits.controller';
import { CollectionVisitsService } from './collection-visits.service';

/** Módulo Cobranzas (clientes con deuda y estados de cuenta). Prisma y auditoría son módulos globales. */
@Module({
  imports: [ErpSyncModule],
  controllers: [
    CollectionsController,
    CollectionsSyncController,
    CollectionVisitsController,
  ],
  providers: [
    CollectionsDebtorsService,
    CollectionsSyncService,
    CollectionsSyncSettingsService,
    CollectionVisitsService,
  ],
  exports: [CollectionsDebtorsService, CollectionVisitsService],
})
export class CollectionsModule {}
