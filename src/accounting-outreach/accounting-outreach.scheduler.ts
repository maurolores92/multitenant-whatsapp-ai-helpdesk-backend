import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AccountingOutreachConfig, AgentArea } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ArgentinaClock, readArgentinaClock } from './argentina-clock';
import { decideOutreach } from './outreach-schedule.policy';
import {
  OutreachTemplateMessage,
  parseOutreachMessages,
  pickInsistenceMessage,
} from './outreach-messages';
import { AccountingOutreachSenderService } from './accounting-outreach-sender.service';

/** Tope de envíos por módulo en cada ejecución (cada minuto) para no saturar la línea. */
export const MAX_SENDS_PER_RUN = 40;

/**
 * Envíos programados de Contadores. Cada minuto (hora argentina), así se respetan horarios cercanos entre sí:
 * 1. Al cambiar de mes reinicia "Respondió", "Sin respuesta" y el contador recibido de todos los clientes
 *    (los contadores de meses anteriores quedan en su historial).
 * 2. Para cada módulo con envíos activos (cada uno aislado: si uno falla, siguen los demás), en cada horario de
 *    los días de campaña manda a quien todavía no mandó el contador su mensaje siguiente: inicial y después
 *    insistencias (sin tope: uno por horario). Si respondió hoy sin el contador, se retoma al día siguiente.
 */
@Injectable()
export class AccountingOutreachScheduler {
  private readonly logger = new Logger(AccountingOutreachScheduler.name);
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: AccountingOutreachSenderService,
  ) {}

  @Cron('* * * * *', { name: 'accounting-outreach' })
  async handleTick() {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      await this.runOnce(new Date());
    } catch (error) {
      this.logger.error(
        `Error en envíos programados de Contadores: ${(error as Error).message}`,
      );
    } finally {
      this.isRunning = false;
    }
  }

  async runOnce(now: Date) {
    const clock = readArgentinaClock(now);
    await this.resetMonthlyCycle(clock.monthKey);

    const configs = await this.prisma.accountingOutreachConfig.findMany({
      where: {
        isEnabled: true,
        agent: { isActive: true, area: AgentArea.ACCOUNTING },
      },
    });
    for (const config of configs) {
      await this.runIsolated(config, clock);
    }
  }

  /**
   * Procesa un módulo sin afectar a los demás: si falla (base de datos, datos inválidos),
   * se registra el error en su última ejecución y se sigue con el próximo módulo.
   */
  private async runIsolated(
    config: AccountingOutreachConfig,
    clock: ArgentinaClock,
  ) {
    try {
      await this.runForConfig(config, clock);
    } catch (error) {
      const message = (error as Error).message || 'error desconocido';
      this.logger.error(
        `[Contadores] Falló el módulo ${config.agentId} (tenant ${config.tenantId}): ${message}`,
      );
      await this.saveRunSummary(
        config.id,
        0,
        `Falla inesperada: ${message}`,
      ).catch(() => undefined);
    }
  }

  private async resetMonthlyCycle(monthKey: string) {
    const { count } = await this.prisma.accountingClient.updateMany({
      where: { OR: [{ cycleMonth: null }, { cycleMonth: { not: monthKey } }] },
      data: {
        hasReplied: false,
        counterReceivedAt: null,
        pendingMediaAt: null,
        unansweredCount: 0,
        lastOutreachLevel: null,
        repliedAtLevel: null,
        replyOrigin: null,
        cycleMonth: monthKey,
      },
    });
    if (count > 0)
      this.logger.log(
        `Nuevo ciclo ${monthKey}: seguimiento reiniciado para ${count} clientes`,
      );
  }

  private async runForConfig(
    config: AccountingOutreachConfig,
    clock: ArgentinaClock,
  ) {
    const messages = parseOutreachMessages(config.messages);
    const candidates = await this.prisma.accountingClient.findMany({
      where: {
        tenantId: config.tenantId,
        isActive: true,
        optedOutAt: null,
        counterReceivedAt: null,
        cycleMonth: clock.monthKey,
      },
      orderBy: { lastAiMessageAt: { sort: 'asc', nulls: 'first' } },
    });

    let sent = 0;
    for (const client of candidates) {
      if (sent >= MAX_SENDS_PER_RUN) break;
      const decision = decideOutreach(config, client, clock);
      if (!decision) continue;

      const message: OutreachTemplateMessage | null =
        decision.kind === 'INITIAL'
          ? messages.initial
          : pickInsistenceMessage(messages, decision.insistenceNumber);
      if (!message?.templateName) {
        return this.saveRunSummary(
          config.id,
          sent,
          'Falta configurar la plantilla de Meta del mensaje a enviar',
        );
      }

      const level = decision.kind === 'INITIAL' ? 0 : decision.insistenceNumber;
      const result = await this.sender.sendTemplate(
        config,
        client,
        message,
        level,
      );
      if (!result.ok) {
        // Un error de Meta suele ser de configuración (plantilla, token): se corta para no repetirlo en cada cliente
        return this.saveRunSummary(
          config.id,
          sent,
          `Meta rechazó el envío a ${client.name}: ${result.error}`,
        );
      }
      sent += 1;
    }

    if (sent > 0) await this.saveRunSummary(config.id, sent);
  }

  private async saveRunSummary(configId: string, sent: number, error?: string) {
    const summary = error
      ? `${sent} enviados. Error: ${error}`
      : `${sent} enviados`;
    await this.prisma.accountingOutreachConfig.update({
      where: { id: configId },
      data: { lastRunAt: new Date(), lastRunSummary: summary.slice(0, 500) },
    });
    if (error) this.logger.warn(`[Contadores] ${summary}`);
  }
}
