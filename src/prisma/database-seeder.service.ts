import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { readBaseUsersPassword } from './base-users-password';
import { PrismaService } from './prisma.service';
import { Role } from '@prisma/client';
import {
  PERMISSION_DEFINITIONS,
  RETIRED_PERMISSION_CODES,
  ROLE_DEFAULT_PERMISSIONS,
} from '../auth/constants/permissions.constant';
import { DEFAULT_GEMINI_MODEL } from '../ai/ai-prompt.helper';
import { ensureDefaultTechnicalAgent } from '../agents/agents.helper';
import { migrateLegacyOperatorRoles } from '../users/legacy-operator-role.migration';
import { migrateTicketsWithOrderToAttended } from '../tickets/attended-status.migration';

@Injectable()
export class DatabaseSeederService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DatabaseSeederService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Se ejecuta automáticamente al arrancar el backend de NestJS
   */
  async onApplicationBootstrap() {
    this.logger.log(
      '--- Verificando estado de la Base de Datos y Seeder Inicial ---',
    );
    try {
      await this.seedPermissionsAndRoles();
      await this.seedDefaultTenantAndUsers();
      const migratedUsers = await migrateLegacyOperatorRoles(this.prisma);
      if (migratedUsers > 0) {
        this.logger.log(
          `✔ ${migratedUsers} usuario(s) migrados a Operador de Soporte Técnico.`,
        );
      }
      const attendedTickets = await migrateTicketsWithOrderToAttended(
        this.prisma,
      );
      if (attendedTickets !== null) {
        this.logger.log(
          `✔ ${attendedTickets} ticket(s) con orden de servicio pasados a Atendida.`,
        );
      }
      await this.seedSampleCustomerAndEquipments();
      this.logger.log(
        '✔ Base de datos inicializada y verificada correctamente.',
      );
    } catch (error) {
      this.logger.error(
        `Error al ejecutar el seeder automático en el arranque: ${error.message}`,
        error.stack,
      );
    }
  }

  /**
   * 1. Permisos Canónicos y Roles (RBAC)
   */
  async seedPermissionsAndRoles() {
    // Permisos dados de baja: borrarlos quita también sus asignaciones a roles y usuarios (onDelete: Cascade)
    const retired = await this.prisma.permission.deleteMany({
      where: { code: { in: [...RETIRED_PERMISSION_CODES] } },
    });
    if (retired.count > 0) {
      this.logger.log(
        `✔ ${retired.count} permiso(s) dados de baja eliminados.`,
      );
    }

    for (const perm of PERMISSION_DEFINITIONS) {
      await this.prisma.permission.upsert({
        where: { code: perm.code },
        update: {
          name: perm.name,
          description: perm.description,
          category: perm.category,
        },
        create: {
          code: perm.code,
          name: perm.name,
          description: perm.description,
          category: perm.category,
        },
      });
    }

    const allPermissions = await this.prisma.permission.findMany();
    const permMap = new Map(allPermissions.map((p) => [p.code, p.id]));

    for (const roleKey of Object.keys(ROLE_DEFAULT_PERMISSIONS) as Role[]) {
      const rolePermCodes = ROLE_DEFAULT_PERMISSIONS[roleKey];
      const expectedIds = rolePermCodes
        .map((code) => permMap.get(code))
        .filter((id): id is string => Boolean(id));

      await this.prisma.rolePermission.deleteMany({
        where: {
          role: roleKey,
          permissionId: { notIn: expectedIds },
        },
      });

      for (const permissionId of expectedIds) {
        await this.prisma.rolePermission.upsert({
          where: {
            role_permissionId: {
              role: roleKey,
              permissionId,
            },
          },
          update: {},
          create: {
            role: roleKey,
            permissionId,
          },
        });
      }
    }
    this.logger.log('✔ Permisos y Matriz de Roles (RBAC) verificados.');
  }

  /**
   * 2. Empresa Inicial (Tenant) y Usuarios con Roles
   */
  async seedDefaultTenantAndUsers() {
    // Sin SEED_ADMIN_PASSWORD, o en producción, no se crean usuarios base
    const basePassword = readBaseUsersPassword();
    const baseHashedPassword = basePassword
      ? await bcrypt.hash(basePassword, 10)
      : null;

    // Recuperar cualquier usuario global (sin compañía) cuyo rol haya quedado degradado por error
    await this.prisma.user.updateMany({
      where: {
        tenantId: null,
        role: { not: Role.SUPER_ADMIN },
      },
      data: {
        role: Role.SUPER_ADMIN,
      },
    });

    // 1. Crear Usuario Superadmin solo si aún no existe ninguno en el sistema
    const superAdminEmail = 'superadmin@admin.com';
    let superAdmin = await this.prisma.user.findFirst({
      where: { role: Role.SUPER_ADMIN },
    });

    if (!superAdmin && baseHashedPassword) {
      superAdmin = await this.prisma.user.create({
        data: {
          name: 'Super Administrador',
          email: superAdminEmail,
          password: baseHashedPassword,
          role: Role.SUPER_ADMIN,
          tenantId: null,
        },
      });
      this.logger.log(
        `✔ Usuario Superadmin creado: ${superAdmin.email} (Rol: SUPER_ADMIN)`,
      );
    } else if (!superAdmin) {
      this.logger.warn(
        'No hay ningún Superadmin. Para crearlo en desarrollo, define SEED_ADMIN_PASSWORD; en producción no se crea.',
      );
    }

    // 2. Crear Empresa Inicial (HelpCopies SRL)
    const defaultSlug = 'helpcopies';
    let tenant = await this.prisma.tenant.findUnique({
      where: { slug: defaultSlug },
    });

    if (!tenant) {
      // Si existía la empresa previa de prueba 'tecnoservicios', migrarla o crear HelpCopies SRL
      const oldTenant = await this.prisma.tenant.findUnique({
        where: { slug: 'tecnoservicios' },
      });

      if (oldTenant) {
        tenant = await this.prisma.tenant.update({
          where: { id: oldTenant.id },
          data: {
            name: 'HelpCopies SRL',
            slug: defaultSlug,
            whatsappPhone: '+54 9 11 5555-0199',
            isSystem: true,
            isActive: true,
          },
        });
        this.logger.log(
          `✔ Empresa actualizada a: ${tenant.name} (${tenant.slug})`,
        );
      } else {
        tenant = await this.prisma.tenant.create({
          data: {
            name: 'HelpCopies SRL',
            slug: defaultSlug,
            whatsappPhone: '+54 9 11 5555-0199',
            aiEnabled: true,
            isSystem: true,
            isActive: true,
          },
        });
        this.logger.log(`✔ Empresa creada: ${tenant.name}`);
      }
    } else if (!tenant.isSystem || !tenant.isActive) {
      tenant = await this.prisma.tenant.update({
        where: { id: tenant.id },
        data: { isSystem: true, isActive: true },
      });
    }

    // 3. Crear Usuario Admin de Compañía (HelpCopies SRL) solo si la compañía no tiene ningún ADMIN
    const companyAdminEmail = 'admin@helpcopies.com';
    let companyAdmin = await this.prisma.user.findFirst({
      where: {
        tenantId: tenant.id,
        role: Role.ADMIN,
      },
    });

    if (!companyAdmin) {
      // Si existía admin@tecnoservicios.com, actualizar su correo
      const oldAdmin = await this.prisma.user.findUnique({
        where: { email: 'admin@tecnoservicios.com' },
      });

      if (oldAdmin) {
        companyAdmin = await this.prisma.user.update({
          where: { id: oldAdmin.id },
          data: {
            tenantId: tenant.id,
            name: 'Administrador HelpCopies',
            email: companyAdminEmail,
          },
        });
        this.logger.log(`✔ Usuario Admin actualizado a: ${companyAdmin.email}`);
      } else if (baseHashedPassword) {
        companyAdmin = await this.prisma.user.create({
          data: {
            tenantId: tenant.id,
            name: 'Administrador HelpCopies',
            email: companyAdminEmail,
            password: baseHashedPassword,
            role: Role.ADMIN,
          },
        });
        this.logger.log(
          `✔ Usuario Admin de Compañía creado: ${companyAdmin.email}`,
        );
      }
    }

    // Migrar modelos Gemini retirados en tenants y agentes existentes hacia el modelo vigente
    await this.prisma.tenant.updateMany({
      where: {
        geminiModel: {
          in: ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'],
        },
      },
      data: {
        geminiModel: DEFAULT_GEMINI_MODEL,
      },
    });

    // Asegurar agente principal de Servicio Técnico y migrar datos históricos
    const technicalAgent = await ensureDefaultTechnicalAgent(
      this.prisma,
      tenant.id,
    );
    if (technicalAgent) {
      await this.prisma.whatsAppAgent.updateMany({
        where: {
          geminiModel: {
            in: ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'],
          },
        },
        data: {
          geminiModel: DEFAULT_GEMINI_MODEL,
        },
      });
      this.logger.log(
        `✔ Agente principal verificado: ${technicalAgent.name} (${technicalAgent.code})`,
      );
    }

    this.logger.log(
      '✔ Usuarios base (Superadmin y Admin de compañía) verificados.',
    );
  }

  /**
   * 3. Cliente de Prueba y Equipos Técnicos
   */
  async seedSampleCustomerAndEquipments() {
    const tenant = await this.prisma.tenant.findFirst({
      where: { slug: 'tecnoservicios' },
    });

    if (!tenant) return;

    const samplePhone = '+5491144442233';

    let customer = await this.prisma.customer.findUnique({
      where: {
        tenantId_phone: {
          tenantId: tenant.id,
          phone: samplePhone,
        },
      },
    });

    if (!customer) {
      customer = await this.prisma.customer.create({
        data: {
          tenantId: tenant.id,
          name: 'Roberto Gómez',
          companyName: 'Sanatorio San Lucas S.R.L.',
          phone: samplePhone,
          email: 'roberto.gomez@sanlucas.com',
          address: 'Av. Libertador 4200, Piso 3',
        },
      });
      this.logger.log(`✔ Cliente de muestra creado: ${customer.companyName}`);

      // Equipos del cliente
      await this.prisma.equipment.createMany({
        data: [
          {
            tenantId: tenant.id,
            customerId: customer.id,
            name: 'Ecoflex 3000',
            brand: 'Sonix Med',
            model: 'ECO-3000',
            serialNumber: 'ECO-9923',
            notes:
              'Equipo de diagnóstico ultrasónico de alta resolución. Último service en septiembre.',
          },
          {
            tenantId: tenant.id,
            customerId: customer.id,
            name: 'Monitor Multiparamétrico MP-50',
            brand: 'Philips',
            model: 'MP-50',
            serialNumber: 'PH-8812',
            notes: 'Monitoreo de signos vitales. En servicio activo.',
          },
        ],
      });
      this.logger.log(
        '✔ Equipos técnicos registrados para el cliente de prueba.',
      );
    }
  }
}
