import { Module } from '@nestjs/common';
import { TicketsService } from './tickets.service';
import { TicketsController } from './tickets.controller';
import { ServiceOrderNoticeService } from './services/service-order-notice.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [WhatsAppModule],
  controllers: [TicketsController],
  providers: [TicketsService, ServiceOrderNoticeService],
  exports: [TicketsService],
})
export class TicketsModule {}
