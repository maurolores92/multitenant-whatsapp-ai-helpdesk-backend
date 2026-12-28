import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { ConversationQueryService } from './services/conversation-query.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { AiModule } from '../ai/ai.module';
import { AccountingOutreachModule } from '../accounting-outreach/accounting-outreach.module';
import { VipContactsModule } from '../vip-contacts/vip-contacts.module';
import { InboundCustomerResolver } from './services/inbound-customer.resolver';
import { InboundMessageService } from './services/inbound-message.service';
import { ActiveConversationService } from './services/active-conversation.service';
import { ContactMessageQueue } from './services/contact-message-queue';
import { ReleasedChatService } from './services/released-chat.service';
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
  providers: [
    ChatService,
    ConversationQueryService,
    InboundCustomerResolver,
    InboundMessageService,
    ActiveConversationService,
    ContactMessageQueue,
    ReleasedChatService,
    MessageDeliveryStatusService,
    SupportGreetingService,
  ],
  exports: [ChatService, MessageDeliveryStatusService],
})
export class ChatModule {}
