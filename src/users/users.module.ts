import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UserAccountService } from './services/user-account.service';
import { UserDeletionService } from './services/user-deletion.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [UsersController],
  providers: [UsersService, UserAccountService, UserDeletionService],
  exports: [UsersService],
})
export class UsersModule {}
