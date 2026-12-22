import { Module } from '@nestjs/common';
import { ErpCustomersController } from './erp-customers.controller';
import { ErpCustomersService } from './erp-customers.service';

/** Prisma es un módulo global. */
@Module({
  controllers: [ErpCustomersController],
  providers: [ErpCustomersService],
})
export class ErpCustomersModule {}
