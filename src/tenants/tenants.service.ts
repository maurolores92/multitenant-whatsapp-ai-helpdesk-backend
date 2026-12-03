import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { resolveEffectivePermissions } from '../auth/permissions.helper';

@Injectable()
export class TenantsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtiene la lista de la empresa única del sistema
   */
  async findAll() {
    const tenants = await this.prisma.tenant.findMany({
      orderBy: { createdAt: 'asc' },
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
