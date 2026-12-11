import { Module } from '@nestjs/common';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AgentConfigAccessService } from './services/agent-config-access.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

@Module({
  imports: [WhatsAppModule],
  controllers: [AgentsController],
  providers: [AgentsService, AgentConfigAccessService],
  exports: [AgentsService],
})
export class AgentsModule {}
