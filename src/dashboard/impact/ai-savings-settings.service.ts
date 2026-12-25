import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { parseTimeOfDay } from '../../accounting-outreach/argentina-clock';
import { UpdateAiSavingsSettingsDto } from './dto/update-ai-savings-settings.dto';
import {
  MAX_TASK_MINUTES,
  resolveTaskMinutes,
  SAVINGS_TASKS,
  SavingsTaskKey,
} from './savings-tasks';

const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Configuración con la que se calcula el ahorro (o la de fábrica si la empresa no tiene una). */
export interface EffectiveSavingsSettings {
  hourlyCost: number;
  taskMinutes: Record<SavingsTaskKey, number>;
  workStartMinutes: number;
  workEndMinutes: number;
}

/**
 * Costo por hora, minutos por tarea y horario laboral de cada empresa para calcular el ahorro de la IA.
 * Solo el superadmin la edita: así el número que ve la empresa no se puede inflar desde su lado.
 */
@Injectable()
export class AiSavingsSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getEffective(tenantId: string): Promise<EffectiveSavingsSettings> {
    const saved = await this.prisma.aiSavingsSettings.findUnique({
      where: { tenantId },
    });
    return {
      hourlyCost: saved?.hourlyCost ?? 0,
      taskMinutes: resolveTaskMinutes(saved?.taskMinutes),
      workStartMinutes: saved?.workStartMinutes ?? 8 * 60,
      workEndMinutes: saved?.workEndMinutes ?? 18 * 60,
    };
  }

  /** Para el formulario del superadmin: cada tarea con su nombre, sus minutos y los de fábrica. */
  async getForEdit(tenantId: string) {
    const settings = await this.getEffective(tenantId);
    return {
      hourlyCost: settings.hourlyCost,
      workStart: toTime(settings.workStartMinutes),
      workEnd: toTime(settings.workEndMinutes),
      tasks: SAVINGS_TASKS.map((task) => ({
        key: task.key,
        area: task.area,
        label: task.label,
        defaultMinutes: task.defaultMinutes,
        minutes: settings.taskMinutes[task.key],
      })),
    };
  }

  async update(
    tenantId: string,
    dto: UpdateAiSavingsSettingsDto,
    userId?: string,
  ) {
    const workStartMinutes = parseTimeOfDay(dto.workStart);
    const workEndMinutes = parseTimeOfDay(dto.workEnd);
    if (
      workStartMinutes === null ||
      workEndMinutes === null ||
      workStartMinutes >= workEndMinutes
    ) {
      throw new BadRequestException(
        'El horario laboral debe terminar después de empezar (HH:mm)',
      );
    }
    const taskMinutes = this.validateTaskMinutes(dto.taskMinutes);

    const data = {
      hourlyCost: dto.hourlyCost,
      taskMinutes: taskMinutes as Prisma.InputJsonValue,
      workStartMinutes,
      workEndMinutes,
      updatedByUserId: userId ?? null,
    };
    await this.prisma.aiSavingsSettings.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'AI_SAVINGS_SETTINGS_UPDATED',
      entity: 'AiSavingsSettings',
      entityId: tenantId,
      payload: {
        hourlyCost: dto.hourlyCost,
        taskMinutes,
        workStart: dto.workStart,
        workEnd: dto.workEnd,
      },
    });
    return this.getForEdit(tenantId);
  }

  private validateTaskMinutes(input: Record<string, unknown>) {
    const result: Partial<Record<SavingsTaskKey, number>> = {};
    for (const task of SAVINGS_TASKS) {
      const value = input[task.key];
      if (value === undefined) continue;
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > MAX_TASK_MINUTES
      ) {
        throw new BadRequestException(
          `Los minutos de "${task.label}" deben estar entre 0 y ${MAX_TASK_MINUTES}`,
        );
      }
      result[task.key] = Math.round(value * 10) / 10;
    }
    const unknown = Object.keys(input).filter(
      (key) => !SAVINGS_TASKS.some((task) => task.key === key),
    );
    if (unknown.length > 0) {
      throw new BadRequestException(`Tarea desconocida: ${unknown.join(', ')}`);
    }
    return result;
  }
}
