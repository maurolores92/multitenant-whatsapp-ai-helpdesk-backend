import { Module } from '@nestjs/common';
import { TicketsService } from './tickets.service';
import { TicketsController } from './tickets.controller';
import { ServiceOrderNoticeService } from './services/service-order-notice.service';
import { TicketConversationCloserService } from './services/ticket-conversation-closer.service';
import { TicketCategoryService } from './services/ticket-category.service';
import { ErpServiceOrderService } from './services/erp-service-order.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { ErpSyncModule } from '../erp-sync/erp-sync.module';
import { AttendedTicketCloserScheduler } from './services/attended-ticket-closer.scheduler';

@Module({
  imports: [WhatsAppModule, ErpSyncModule],
  controllers: [TicketsController],
  providers: [
    TicketsService,
    ServiceOrderNoticeService,
    TicketConversationCloserService,
    TicketCategoryService,
    ErpServiceOrderService,
    AttendedTicketCloserScheduler,
  ],
  exports: [TicketsService],
})
export class TicketsModule {}
