import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { ConversationQueryService } from './services/conversation-query.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { AiModule } from '../ai/ai.module';
import { AccountingOutreachModule } from '../accounting-outreach/accounting-outreach.module';
import { VipContactsModule } from '../vip-contacts/vip-contacts.module';
import { InboundCustomerResolver } from './services/inbound-customer.resolver';
import { MessageDeliveryStatusService } from './services/message-delivery-status.service';
import { SupportGreetingService } from './services/support-greeting.service';

@Module({
  imports: [
    forwardRef(() => WhatsAppModule),
    forwardRef(() => AiModule),
    forwardRef(() => AccountingOutreachModule),
    VipContactsModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, ConversationQueryService, InboundCustomerResolver, MessageDeliveryStatusService, SupportGreetingService],
  exports: [ChatService, MessageDeliveryStatusService],
})
export class ChatModule {}
