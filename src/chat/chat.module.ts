import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { ConversationQueryService } from './services/conversation-query.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { AiModule } from '../ai/ai.module';
import { AccountingOutreachModule } from '../accounting-outreach/accounting-outreach.module';

@Module({
  imports: [
    forwardRef(() => WhatsAppModule),
    forwardRef(() => AiModule),
    forwardRef(() => AccountingOutreachModule),
  ],
  controllers: [ChatController],
  providers: [ChatService, ConversationQueryService],
  exports: [ChatService],
})
export class ChatModule {}
