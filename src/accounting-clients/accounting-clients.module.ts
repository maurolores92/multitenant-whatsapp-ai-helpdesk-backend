import { Module } from '@nestjs/common';
import { AccountingClientsController } from './accounting-clients.controller';
import { AccountingClientsService } from './accounting-clients.service';
import { AccountingClientsImportService } from './services/accounting-clients-import.service';
import { AccountingClientOptOutService } from './services/accounting-client-opt-out.service';
import { AccountingCounterService } from './services/accounting-counter.service';
import { AccountingCountersExportService } from './services/accounting-counters-export.service';

@Module({
  controllers: [AccountingClientsController],
  providers: [
    AccountingClientsService,
    AccountingClientsImportService,
    AccountingClientOptOutService,
    AccountingCounterService,
    AccountingCountersExportService,
  ],
  exports: [
    AccountingClientsService,
    AccountingClientOptOutService,
    AccountingCounterService,
  ],
})
export class AccountingClientsModule {}
