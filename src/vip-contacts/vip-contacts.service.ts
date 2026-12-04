import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { normalizeArgentinePhone } from '../contacts/argentine-phone.normalizer';
import { CreateVipContactDto } from './dto/create-vip-contact.dto';
import { UpdateVipContactDto } from './dto/update-vip-contact.dto';
import { UpdateVipContactStatusDto } from './dto/update-vip-contact-status.dto';

const AUDIT_ENTITY = 'VipContact';

/**
 * Clientes VIP de Soporte Técnico: la IA nunca les responde mientras estén activos.
 * Alta, edición, activación y baja (exclusivo del superadministrador).
 */
@Injectable()
export class VipContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  list(tenantId: string) {
    return this.prisma.vipContact.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    });
  }

  /** Indica si el número pertenece a un Cliente VIP activo (acepta cualquier formato). */
  async isActiveVip(tenantId: string, rawPhone: string): Promise<boolean> {
    const phone = normalizeArgentinePhone(rawPhone);
    if (!phone) return false;

    const vip = await this.prisma.vipContact.findUnique({
      where: { tenantId_phone: { tenantId, phone } },
      select: { isActive: true },
    });
    return Boolean(vip?.isActive);
  }

  async create(tenantId: string, dto: CreateVipContactDto, userId?: string) {
    const phone = this.requireValidPhone(dto.phone);
    await this.assertPhoneAvailable(tenantId, phone);

    const contact = await this.prisma.vipContact.create({
      data: { tenantId, name: dto.name.trim(), phone },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'VIP_CONTACT_CREATED',
      entity: AUDIT_ENTITY,
      entityId: contact.id,
      payload: { name: contact.name, phone: contact.phone },
    });
    return contact;
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateVipContactDto,
    userId?: string,
  ) {
    const existing = await this.findOwned(tenantId, id);
    const data: Prisma.VipContactUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.phone !== undefined) {
      const phone = this.requireValidPhone(dto.phone);
      if (phone !== existing.phone)
        await this.assertPhoneAvailable(tenantId, phone);
      data.phone = phone;
    }

    const contact = await this.prisma.vipContact.update({
      where: { id },
      data,
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'VIP_CONTACT_UPDATED',
      entity: AUDIT_ENTITY,
      entityId: id,
      payload: { ...dto },
    });
    return contact;
  }

  async setStatus(
    tenantId: string,
    id: string,
    dto: UpdateVipContactStatusDto,
    userId?: string,
  ) {
    await this.findOwned(tenantId, id);
    const contact = await this.prisma.vipContact.update({
      where: { id },
      data: { isActive: dto.isActive },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: dto.isActive ? 'VIP_CONTACT_ENABLED' : 'VIP_CONTACT_DISABLED',
      entity: AUDIT_ENTITY,
      entityId: id,
    });
    return contact;
  }

  async remove(tenantId: string, id: string, userId?: string) {
    const existing = await this.findOwned(tenantId, id);
    await this.prisma.vipContact.delete({ where: { id } });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'VIP_CONTACT_DELETED',
      entity: AUDIT_ENTITY,
      entityId: id,
      payload: { name: existing.name, phone: existing.phone },
    });
    return { success: true, id };
  }

  private requireValidPhone(rawPhone: string): string {
    const phone = normalizeArgentinePhone(rawPhone);
    if (!phone) {
      throw new BadRequestException(
        'El teléfono no es un celular argentino válido (ej. 11 1234-5678)',
      );
    }
    return phone;
  }

  private async assertPhoneAvailable(tenantId: string, phone: string) {
    const duplicate = await this.prisma.vipContact.findUnique({
      where: { tenantId_phone: { tenantId, phone } },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe un Cliente VIP con ese teléfono');
    }
  }

  private async findOwned(tenantId: string, id: string) {
    const contact = await this.prisma.vipContact.findFirst({
      where: { id, tenantId },
    });
    if (!contact) {
      throw new NotFoundException('Cliente VIP no encontrado');
    }
    return contact;
  }
}
