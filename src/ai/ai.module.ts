import { Module, forwardRef } from '@nestjs/common';
import { AiSupportService } from './ai-support.service';
import { ModuleHandoffService } from './module-handoff.service';
import { AiTicketEscalationService } from './services/ai-ticket-escalation.service';
import { BotReplySenderService } from './services/bot-reply-sender.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [forwardRef(() => WhatsAppModule)],
  providers: [
    AiSupportService,
    ModuleHandoffService,
    AiTicketEscalationService,
    BotReplySenderService,
  ],
  exports: [AiSupportService],
})
export class AiModule {}
