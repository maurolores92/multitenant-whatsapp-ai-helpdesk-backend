import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateHolidayDto } from './dto/holiday.dto';
import { AiTrainingPermissionGuard } from './guards/ai-training-permission.guard';
import { HolidaysService } from './services/holidays.service';

interface HolidayEditor {
  id: string;
  role: Role;
  tenantId: string | null;
}

/** Feriados de la empresa. Los administra quien puede configurar la IA. */
@Controller('tenants/:tenantId/ai-training/holidays')
@UseGuards(JwtAuthGuard, AiTrainingPermissionGuard)
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  findUpcoming(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: HolidayEditor,
  ) {
    this.assertTenantAccess(tenantId, user);
    return this.holidays.findUpcoming(tenantId);
  }

  @Post()
  create(
    @Param('tenantId') tenantId: string,
    @Body() dto: CreateHolidayDto,
    @CurrentUser() user: HolidayEditor,
  ) {
    this.assertTenantAccess(tenantId, user);
    return this.holidays.create(tenantId, dto, user.id);
  }

  @Delete(':holidayId')
  remove(
    @Param('tenantId') tenantId: string,
    @Param('holidayId') holidayId: string,
    @CurrentUser() user: HolidayEditor,
  ) {
    this.assertTenantAccess(tenantId, user);
    return this.holidays.remove(tenantId, holidayId, user.id);
  }

  private assertTenantAccess(tenantId: string, user: HolidayEditor) {
    if (user.role !== Role.SUPER_ADMIN && user.tenantId !== tenantId) {
      throw new ForbiddenException(
        'No tienes acceso a la configuración de esta empresa',
      );
    }
  }
}
