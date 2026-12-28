import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { argentinaDate } from '../../ai/business-calendar';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateHolidayDto } from '../dto/holiday.dto';

const HOLIDAY_FIELDS = { id: true, date: true, name: true } as const;

/** Feriados de la empresa: esos días la IA informa que no hay atención. */
@Injectable()
export class HolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  /** Los de hoy en adelante, del más próximo al más lejano. */
  findUpcoming(tenantId: string) {
    return this.prisma.companyHoliday.findMany({
      where: { tenantId, date: { gte: argentinaDate() } },
      orderBy: { date: 'asc' },
      select: HOLIDAY_FIELDS,
    });
  }

  async create(tenantId: string, dto: CreateHolidayDto, actorUserId: string) {
    const { date } = dto;
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('El nombre del feriado es obligatorio');
    }
    if (date < argentinaDate()) {
      throw new BadRequestException('Esa fecha ya pasó');
    }
    const existing = await this.prisma.companyHoliday.findUnique({
      where: { tenantId_date: { tenantId, date } },
      select: { name: true },
    });
    if (existing) {
      throw new ConflictException(
        `Ese día ya está cargado como feriado (${existing.name})`,
      );
    }

    const holiday = await this.prisma.companyHoliday.create({
      data: { tenantId, date, name },
      select: HOLIDAY_FIELDS,
    });
    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'HOLIDAY_CREATED',
      entity: 'CompanyHoliday',
      entityId: holiday.id,
      payload: { date, name },
    });
    return holiday;
  }

  async remove(tenantId: string, holidayId: string, actorUserId: string) {
    const { count } = await this.prisma.companyHoliday.deleteMany({
      where: { id: holidayId, tenantId },
    });
    if (count === 0) throw new NotFoundException('Feriado no encontrado');

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'HOLIDAY_DELETED',
      entity: 'CompanyHoliday',
      entityId: holidayId,
    });
    return { success: true };
  }
}
