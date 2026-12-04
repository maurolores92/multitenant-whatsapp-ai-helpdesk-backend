import { Injectable, Logger } from '@nestjs/common';
import { Customer } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Busca o registra el contacto de WhatsApp que escribe, con el teléfono normalizado a E.164 ('+' y dígitos).
 * Actualiza el teléfono guardado y reemplaza el nombre genérico cuando Meta informa el nombre real.
 */
@Injectable()
export class InboundCustomerResolver {
  private readonly logger = new Logger(InboundCustomerResolver.name);

  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    tenantId: string,
    fromPhone: string,
    customerName?: string,
  ): Promise<Customer> {
    const digits = fromPhone.replace(/\D/g, '');
    const normalizedPhone = digits ? `+${digits}` : fromPhone.trim();
    const phoneCandidates = Array.from(
      new Set([normalizedPhone, digits, fromPhone.trim()].filter(Boolean)),
    );

    const customer = await this.prisma.customer.findFirst({
      where: { tenantId, phone: { in: phoneCandidates } },
    });

    if (!customer) {
      const created = await this.prisma.customer.create({
        data: {
          tenantId,
          phone: normalizedPhone,
          name:
            customerName ||
            `Cliente WhatsApp (${digits.slice(-4) || fromPhone.slice(-4)})`,
        },
      });
      this.logger.log(
        `Nuevo contacto WhatsApp creado para tenant ${tenantId}: ${created.name} (${normalizedPhone})`,
      );
      return created;
    }

    const updateData: Partial<Pick<Customer, 'phone' | 'name'>> = {};
    if (customer.phone !== normalizedPhone) updateData.phone = normalizedPhone;
    if (customerName && customer.name.startsWith('Cliente WhatsApp'))
      updateData.name = customerName;
    if (Object.keys(updateData).length === 0) return customer;

    return this.prisma.customer.update({
      where: { id: customer.id },
      data: updateData,
    });
  }
}
