import { Module, forwardRef } from '@nestjs/common';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { AccountingOutreachController } from './accounting-outreach.controller';
import { AccountingOutreachConfigService } from './accounting-outreach-config.service';
import { AccountingOutreachSenderService } from './accounting-outreach-sender.service';
import { AccountingOutreachScheduler } from './accounting-outreach.scheduler';
import { AccountingReplyService } from './accounting-reply.service';

@Module({
  imports: [forwardRef(() => WhatsAppModule)],
  controllers: [AccountingOutreachController],
  providers: [
    AccountingOutreachConfigService,
    AccountingOutreachSenderService,
    AccountingOutreachScheduler,
    AccountingReplyService,
  ],
  exports: [AccountingReplyService],
})
export class AccountingOutreachModule {}
