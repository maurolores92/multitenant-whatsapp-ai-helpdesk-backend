import { Module } from '@nestjs/common';
import { AccountingClientsController } from './accounting-clients.controller';
import { AccountingClientsService } from './accounting-clients.service';
import { AccountingClientsImportService } from './services/accounting-clients-import.service';
import { AccountingClientOptOutService } from './services/accounting-client-opt-out.service';

@Module({
  controllers: [AccountingClientsController],
  providers: [
    AccountingClientsService,
    AccountingClientsImportService,
    AccountingClientOptOutService,
  ],
  exports: [AccountingClientsService, AccountingClientOptOutService],
})
export class AccountingClientsModule {}
