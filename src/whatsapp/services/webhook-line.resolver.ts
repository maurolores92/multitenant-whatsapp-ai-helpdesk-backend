import { Injectable, Logger } from '@nestjs/common';
import { Tenant, WhatsAppAgent } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ensureDefaultTechnicalAgent } from '../../agents/agents.helper';

export interface WebhookLine {
  tenant: Tenant;
  agent: WhatsAppAgent | null;
}

/**
 * Identifica a qué línea (agente) y empresa pertenece el número de Meta (`phone_number_id`) de un aviso.
 * Un número que no está registrado se descarta: nunca se asigna a otra empresa.
 */
@Injectable()
export class WebhookLineResolver {
  private readonly logger = new Logger(WebhookLineResolver.name);

  constructor(private readonly prisma: PrismaService) {}

  async resolve(phoneNumberId: string): Promise<WebhookLine | null> {
    const line =
      (await this.findByAgent(phoneNumberId)) ??
      (await this.findByLegacyTenant(phoneNumberId));

    if (!line) {
      this.logger.warn(
        `Aviso de Meta para el Phone Number ID ${phoneNumberId}, que no está registrado en ninguna línea. Descartado.`,
      );
      return null;
    }
    if (!line.tenant.isActive) {
      this.logger.warn(
        `Aviso para el Phone Number ID ${phoneNumberId} de una empresa inactiva. Descartado.`,
      );
      return null;
    }
    if (line.agent && !line.agent.isActive) {
      this.logger.warn(
        `Aviso para la línea inactiva '${line.agent.name}' (${phoneNumberId}). Descartado.`,
      );
      return null;
    }

    return line;
  }

  private async findByAgent(
    phoneNumberId: string,
  ): Promise<WebhookLine | null> {
    const agent = await this.prisma.whatsAppAgent.findUnique({
      where: { whatsappPhoneNumberId: phoneNumberId },
      include: { tenant: true },
    });
    if (!agent) return null;

    const { tenant, ...agentFields } = agent;
    return { tenant, agent: agentFields };
  }

  /** Compatibilidad: número guardado solo en la empresa (antes de que existieran las líneas por módulo). */
  private async findByLegacyTenant(
    phoneNumberId: string,
  ): Promise<WebhookLine | null> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { whatsappPhoneNumberId: phoneNumberId },
    });
    if (!tenant) return null;

    const agent = await ensureDefaultTechnicalAgent(this.prisma, tenant.id);
    return { tenant, agent: agent ?? null };
  }
}
