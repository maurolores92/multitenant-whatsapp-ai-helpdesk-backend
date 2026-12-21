import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { resolveEffectivePermissions } from '../auth/permissions.helper';

/** Credenciales de la empresa: nunca salen por la API. */
const TENANT_SECRET_FIELDS = {
  whatsappAccessToken: true,
  geminiApiKey: true,
  whatsappQr: true,
} satisfies Prisma.TenantOmit;

@Injectable()
export class TenantsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtiene la lista de la empresa única del sistema
   */
  async findAll() {
    const tenants = await this.prisma.tenant.findMany({
      orderBy: { createdAt: 'asc' },
      omit: TENANT_SECRET_FIELDS,
      include: {
        _count: {
          select: {
            users: true,
            customers: true,
            tickets: true,
            conversations: true,
          },
        },
        users: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            areas: true,
            isActive: true,
            useCustomPermissions: true,
          },
        },
      },
    });

    return Promise.all(
      tenants.map(async (tenant) => ({
        ...tenant,
        users: await Promise.all(
          tenant.users.map(async (u) => ({
            ...u,
            permissions: await resolveEffectivePermissions(this.prisma, u),
          })),
        ),
      })),
    );
  }

  /**
   * Obtiene el detalle de una compañía por ID
   */
  async findOne(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      omit: TENANT_SECRET_FIELDS,
      include: {
        _count: {
          select: {
            users: true,
            customers: true,
            tickets: true,
            conversations: true,
          },
        },
        users: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            areas: true,
            isActive: true,
            useCustomPermissions: true,
            createdAt: true,
          },
        },
      },
    });

    if (!tenant) {
      throw new NotFoundException('Compañía no encontrada');
    }

    return {
      ...tenant,
      users: await Promise.all(
        tenant.users.map(async (u) => ({
          ...u,
          permissions: await resolveEffectivePermissions(this.prisma, u),
        })),
      ),
    };
  }
}
