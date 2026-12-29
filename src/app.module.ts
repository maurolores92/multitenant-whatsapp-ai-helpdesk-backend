import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { WhatsAppModule } from './whatsapp/whatsapp.module';
import { ChatModule } from './chat/chat.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AiModule } from './ai/ai.module';
import { TicketsModule } from './tickets/tickets.module';
import { TenantsModule } from './tenants/tenants.module';
import { AiTrainingModule } from './ai-training/ai-training.module';
import { UsersModule } from './users/users.module';
import { ErpSyncModule } from './erp-sync/erp-sync.module';
import { AgentsModule } from './agents/agents.module';
import { AccountingClientsModule } from './accounting-clients/accounting-clients.module';
import { ScheduleModule } from '@nestjs/schedule';
import { AccountingOutreachModule } from './accounting-outreach/accounting-outreach.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { VipContactsModule } from './vip-contacts/vip-contacts.module';
import { CollectionsModule } from './collections/collections.module';
import { ErpCustomersModule } from './erp-customers/erp-customers.module';
import { SecurityModule } from './security/security.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    AuthModule,
    NotificationsModule,
    WhatsAppModule,
    ChatModule,
    AiModule,
    TicketsModule,
    TenantsModule,
    AiTrainingModule,
    UsersModule,
    ErpSyncModule,
    AgentsModule,
    AccountingClientsModule,
    AccountingOutreachModule,
    DashboardModule,
    VipContactsModule,
    CollectionsModule,
    ErpCustomersModule,
    SecurityModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
