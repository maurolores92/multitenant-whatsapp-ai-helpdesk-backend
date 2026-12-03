import { Module, forwardRef } from '@nestjs/common';
import { AiSupportService } from './ai-support.service';
import { ModuleHandoffService } from './module-handoff.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [forwardRef(() => WhatsAppModule)],
  providers: [AiSupportService, ModuleHandoffService],
  exports: [AiSupportService],
})
export class AiModule {}
