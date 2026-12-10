import { Module, forwardRef } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MetaCloudApiService } from './providers/meta-cloud-api.service';
import { MetaEmbeddedSignupService } from './providers/meta-embedded-signup.service';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { ChatModule } from '../chat/chat.module';
import { MetaWebhookSignatureGuard } from './guards/meta-webhook-signature.guard';
import { WebhookLineResolver } from './services/webhook-line.resolver';

@Module({
  imports: [
    HttpModule.register({
      timeout: 10000,
      maxRedirects: 5,
    }),
    forwardRef(() => ChatModule),
  ],
  controllers: [WhatsAppWebhookController],
  providers: [
    MetaCloudApiService,
    MetaEmbeddedSignupService,
    MetaWebhookSignatureGuard,
    WebhookLineResolver,
  ],
  exports: [MetaCloudApiService, MetaEmbeddedSignupService],
})
export class WhatsAppModule {}
