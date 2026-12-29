import { Module, forwardRef } from '@nestjs/common';
import { AiSupportService } from './ai-support.service';
import { ModuleHandoffService } from './module-handoff.service';
import { AiTicketEscalationService } from './services/ai-ticket-escalation.service';
import { BotReplySenderService } from './services/bot-reply-sender.service';
import { AiReplySchedulerService } from './services/ai-reply-scheduler.service';
import { AudioTranscriptionService } from './services/audio-transcription.service';
import { ChatReviewService } from './services/chat-review.service';
import { TechnicalDiagnosticService } from './services/technical-diagnostic.service';
import { ChatAiEvaluationService } from './services/chat-ai-evaluation.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { CollectionsModule } from '../collections/collections.module';

@Module({
  imports: [forwardRef(() => WhatsAppModule), CollectionsModule],
  providers: [
    AiSupportService,
    ModuleHandoffService,
    AiTicketEscalationService,
    BotReplySenderService,
    AiReplySchedulerService,
    AudioTranscriptionService,
    ChatReviewService,
    TechnicalDiagnosticService,
    ChatAiEvaluationService,
  ],
  exports: [
    AiReplySchedulerService,
    ChatAiEvaluationService,
    ChatReviewService,
    TechnicalDiagnosticService,
  ],
})
export class AiModule {}
