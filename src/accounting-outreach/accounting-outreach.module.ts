import { Module, forwardRef } from '@nestjs/common';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { AccountingClientsModule } from '../accounting-clients/accounting-clients.module';
import { AccountingOutreachController } from './accounting-outreach.controller';
import { AccountingOutreachConfigService } from './accounting-outreach-config.service';
import { AccountingOutreachSenderService } from './accounting-outreach-sender.service';
import { AccountingOutreachScheduler } from './accounting-outreach.scheduler';
import { AccountingReplyService } from './accounting-reply.service';
import { CounterPhotoReader } from './counter-photo.reader';
import { OutreachDeliveryFailureService } from './outreach-delivery-failure.service';

@Module({
  imports: [forwardRef(() => WhatsAppModule), AccountingClientsModule],
  controllers: [AccountingOutreachController],
  providers: [
    AccountingOutreachConfigService,
    AccountingOutreachSenderService,
    AccountingOutreachScheduler,
    AccountingReplyService,
    CounterPhotoReader,
    OutreachDeliveryFailureService,
  ],
  exports: [AccountingReplyService, OutreachDeliveryFailureService],
})
export class AccountingOutreachModule {}
