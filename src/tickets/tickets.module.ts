import { Module } from '@nestjs/common';
import { TicketsService } from './tickets.service';
import { TicketsController } from './tickets.controller';
import { ServiceOrderNoticeService } from './services/service-order-notice.service';
import { TicketConversationCloserService } from './services/ticket-conversation-closer.service';
import { TicketCategoryService } from './services/ticket-category.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [WhatsAppModule],
  controllers: [TicketsController],
  providers: [
    TicketsService,
    ServiceOrderNoticeService,
    TicketConversationCloserService,
    TicketCategoryService,
  ],
  exports: [TicketsService],
})
export class TicketsModule {}
