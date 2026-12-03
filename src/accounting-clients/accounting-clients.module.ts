import { Module } from '@nestjs/common';
import { AccountingClientsController } from './accounting-clients.controller';
import { AccountingClientsService } from './accounting-clients.service';
import { AccountingClientsImportService } from './services/accounting-clients-import.service';

@Module({
  controllers: [AccountingClientsController],
  providers: [AccountingClientsService, AccountingClientsImportService],
  exports: [AccountingClientsService],
})
export class AccountingClientsModule {}
