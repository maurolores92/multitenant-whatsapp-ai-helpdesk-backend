import { Module } from '@nestjs/common';
import { CollectionsController } from './collections.controller';
import { CollectionsDebtorsService } from './collections-debtors.service';

/** Módulo Cobranzas (clientes con deuda). Prisma y auditoría son módulos globales. */
@Module({
  controllers: [CollectionsController],
  providers: [CollectionsDebtorsService],
})
export class CollectionsModule {}
