import { Global, Module } from '@nestjs/common';
import { EventsGateway } from './events.gateway';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { ConversationEventsPublisher } from './conversation-events.publisher';
import { AuthModule } from '../auth/auth.module';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [NotificationsController],
  providers: [EventsGateway, NotificationsService, ConversationEventsPublisher],
  exports: [EventsGateway, NotificationsService, ConversationEventsPublisher],
})
export class NotificationsModule {}
