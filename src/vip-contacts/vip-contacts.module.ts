import { Module } from '@nestjs/common';
import { VipContactsController } from './vip-contacts.controller';
import { VipContactsService } from './vip-contacts.service';
import { VipConversationHandoffService } from './services/vip-conversation-handoff.service';

/** Prisma, auditoría y notificaciones son módulos globales. */
@Module({
  controllers: [VipContactsController],
  providers: [VipContactsService, VipConversationHandoffService],
  exports: [VipConversationHandoffService, VipContactsService],
})
export class VipContactsModule {}
