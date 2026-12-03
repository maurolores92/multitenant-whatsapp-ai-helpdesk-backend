import { Module, forwardRef } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { ConversationQueryService } from './services/conversation-query.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [forwardRef(() => WhatsAppModule), forwardRef(() => AiModule)],
  controllers: [ChatController],
  providers: [ChatService, ConversationQueryService],
  exports: [ChatService],
})
export class ChatModule {}
