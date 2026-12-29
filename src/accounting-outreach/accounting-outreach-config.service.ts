import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AgentArea, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { toOutreachTemplateOptions } from './meta-template.mapper';
import {
  MAX_TEMPLATE_MESSAGES,
  OutreachMessages,
  parseOutreachMessages,
} from './outreach-messages';
import { UpdateOutreachConfigDto } from './dto/update-outreach-config.dto';
import { MAX_CAMPAIGN_DAY } from './outreach-schedule.policy';

const DEFAULT_CONFIG = {
  isEnabled: false,
  firstSendDay: 1,
  sendDays: 1,
  sendTimes: ['09:00', '13:00', '17:00'],
  lastRunAt: null,
  lastRunSummary: null,
};

/**
 * Horarios sin repetir y en orden; la campaña tiene que entrar en un mes de 31 días. En los meses
 * más cortos se adelanta para terminar el último día (ver campaignWindow).
 */
const normalizeSchedule = (dto: UpdateOutreachConfigDto) => {
  const sendTimes = [...new Set(dto.sendTimes)].sort();
  if (sendTimes.length !== dto.sendTimes.length) {
    throw new BadRequestException('Hay horarios de envío repetidos');
  }
  const lastDay = dto.firstSendDay + dto.sendDays - 1;
  if (lastDay > MAX_CAMPAIGN_DAY) {
    throw new BadRequestException(
      `La campaña terminaría el día ${lastDay}: debe terminar a más tardar el día ${MAX_CAMPAIGN_DAY}`,
    );
  }
  return sendTimes;
};

/**
 * Cuántas plantillas hay que configurar: una por horario de la campaña, hasta 3 (la inicial y 2
 * insistencias). Si hay más horarios, se repite la última insistencia.
 */
export const requiredTemplateMessages = (
  sendDays: number,
  sendTimesCount: number,
) => Math.min(MAX_TEMPLATE_MESSAGES, sendDays * sendTimesCount);

/** Para activar los envíos, cada mensaje que el sistema puede mandar tiene que estar completo. */
const assertReadyToEnable = (
  dto: UpdateOutreachConfigDto,
  messages: OutreachMessages,
  sendTimesCount: number,
) => {
  const problems: string[] = [];
  if (!messages.initial.templateName)
    problems.push('la plantilla de Meta del mensaje inicial');
  const levels = requiredTemplateMessages(dto.sendDays, sendTimesCount) - 1;
  for (let level = 1; level <= levels; level += 1) {
    if (!messages.insistences[level - 1]?.templateName)
      problems.push(`la plantilla de Meta de la insistencia nivel ${level}`);
  }
  if (!messages.final.body.trim())
    problems.push('el texto de confirmación del contador');

  if (problems.length > 0) {
    throw new BadRequestException(
      `Para activar los envíos falta completar: ${problems.join(', ')}`,
    );
  }
};

/**
 * Configuración de los envíos programados de un módulo de Contadores (días, horas, hasta 3 plantillas y
 * la confirmación del contador).
 */
@Injectable()
export class AccountingOutreachConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly metaCloudApi: MetaCloudApiService,
  ) {}

  /** Plantillas aprobadas en la cuenta de WhatsApp Business de la línea de Contadores, para elegir cuál enviar. */
  async listTemplates(tenantId: string, agentId: string) {
    await this.findAccountingAgent(tenantId, agentId);
    const templates = await this.metaCloudApi.listMessageTemplates({
      tenantId,
      agentId,
    });
    return toOutreachTemplateOptions(templates);
  }

  async getConfig(tenantId: string, agentId: string) {
    await this.findAccountingAgent(tenantId, agentId);
    const config = await this.prisma.accountingOutreachConfig.findUnique({
      where: { agentId },
    });
    if (!config)
      return {
        agentId,
        ...DEFAULT_CONFIG,
        messages: parseOutreachMessages({}),
      };
    return { ...config, messages: parseOutreachMessages(config.messages) };
  }

  async updateConfig(
    tenantId: string,
    agentId: string,
    dto: UpdateOutreachConfigDto,
    userId?: string,
  ) {
    await this.findAccountingAgent(tenantId, agentId);
    const messages = parseOutreachMessages(dto.messages);
    const sendTimes = normalizeSchedule(dto);
    const insistences = messages.insistences.slice(
      0,
      requiredTemplateMessages(dto.sendDays, sendTimes.length) - 1,
    );
    if (dto.isEnabled) assertReadyToEnable(dto, messages, sendTimes.length);

    const data = {
      isEnabled: dto.isEnabled,
      firstSendDay: dto.firstSendDay,
      sendDays: dto.sendDays,
      sendTimes,
      messages: {
        ...messages,
        insistences,
      } as unknown as Prisma.InputJsonValue,
    };
    const config = await this.prisma.accountingOutreachConfig.upsert({
      where: { agentId },
      update: data,
      create: { tenantId, agentId, ...data },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_OUTREACH_CONFIG_UPDATED',
      entity: 'AccountingOutreachConfig',
      entityId: config.id,
      payload: { ...data, messages: undefined },
    });
    return { ...config, messages: { ...messages, insistences } };
  }

  private async findAccountingAgent(tenantId: string, agentId: string) {
    const agent = await this.prisma.whatsAppAgent.findFirst({
      where: { id: agentId, tenantId },
      select: { id: true, area: true },
    });
    if (!agent) throw new NotFoundException('Módulo no encontrado');
    if (agent.area !== AgentArea.ACCOUNTING) {
      throw new BadRequestException(
        'Los envíos programados son solo del módulo Contadores',
      );
    }
    return agent;
  }
}
