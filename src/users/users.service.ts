import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { Role } from '@prisma/client';
import {
  ACCOUNTING_BUNDLE,
  COLLECTIONS_BUNDLE,
  PERMISSION_DEFINITIONS,
  ROLE_DEFAULT_PERMISSIONS,
  TECHNICAL_SERVICE_BUNDLE,
} from '../auth/constants/permissions.constant';
import { resolveEffectivePermissions } from '../auth/permissions.helper';
import { ASSIGNABLE_AREAS } from '../auth/area-access.helper';
import { USER_PUBLIC_SELECT } from './user-public-select.constant';
import { assertCanManageUsers } from './user-management.policy';
import { UserAccountService } from './services/user-account.service';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly userAccountService: UserAccountService,
  ) {}

  /**
   * Catálogo de permisos y módulos disponibles para asignación por usuario
   */
  async getPermissionsCatalog(currentUser: any) {
    assertCanManageUsers(currentUser, 'No tienes permisos para consultar el catálogo de permisos');

    return {
      permissions: PERMISSION_DEFINITIONS,
      roleDefaults: ROLE_DEFAULT_PERMISSIONS,
      bundles: {
        TECHNICAL_SERVICE: TECHNICAL_SERVICE_BUNDLE,
        ACCOUNTING: ACCOUNTING_BUNDLE,
        COLLECTIONS: COLLECTIONS_BUNDLE,
      },
      areas: ASSIGNABLE_AREAS,
    };
  }

  /**
   * Obtiene la lista de usuarios de la compañía actual (o todas si es Superadmin)
   */
  async findAll(currentUser: any, queryTenantId?: string) {
    assertCanManageUsers(currentUser, 'Solo administradores pueden consultar el listado de usuarios');

    // Los usuarios eliminados no se listan
    const where: any = { deletedAt: null };

    if (currentUser.role !== Role.SUPER_ADMIN) {
      if (!currentUser.tenantId) {
        throw new ForbiddenException('El usuario administrador no tiene una compañía asociada');
      }
      where.tenantId = currentUser.tenantId;
    } else if (queryTenantId) {
      where.tenantId = queryTenantId;
    }

    const users = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        ...USER_PUBLIC_SELECT,
        tenant: { select: { id: true, name: true, slug: true } },
      },
    });

    return Promise.all(
      users.map(async (u) => ({
        ...u,
        permissions: await resolveEffectivePermissions(this.prisma, u),
      })),
    );
  }

  /**
   * Obtiene el detalle de un usuario específico
   */
  async findOne(id: string, currentUser: any) {
    assertCanManageUsers(currentUser, 'Solo administradores pueden consultar el detalle de un usuario');

    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: {
        ...USER_PUBLIC_SELECT,
        tenant: { select: { id: true, name: true, slug: true } },
      },
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    if (currentUser.role !== Role.SUPER_ADMIN && user.tenantId !== currentUser.tenantId) {
      throw new ForbiddenException('No tienes permisos para consultar este usuario');
    }

    return {
      ...user,
      permissions: await resolveEffectivePermissions(this.prisma, user),
    };
  }

  /**
   * Crea un nuevo usuario en la empresa (rol, módulos y permisos)
   */
  async create(dto: CreateUserDto, currentUser: any) {
    return this.userAccountService.create(dto, currentUser);
  }

  /**
   * Modifica los datos básicos, rol, módulos o permisos de un usuario existente
   */
  async update(id: string, dto: UpdateUserDto, currentUser: any) {
    return this.userAccountService.update(id, dto, currentUser);
  }

  /**
   * Modifica la contraseña de un usuario
   */
  async changePassword(id: string, dto: ChangePasswordDto, currentUser: any) {
    if (currentUser.role !== Role.SUPER_ADMIN && currentUser.role !== Role.ADMIN) {
      throw new ForbiddenException('Solo administradores pueden cambiar contraseñas de usuarios');
    }

    const existingUser = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existingUser) {
      throw new NotFoundException('Usuario no encontrado');
    }

    if (currentUser.role === Role.ADMIN && existingUser.tenantId !== currentUser.tenantId) {
      throw new ForbiddenException('No tienes permisos para modificar este usuario');
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(dto.newPassword, salt);

    await this.prisma.user.update({
      where: { id },
      data: { password: hashedPassword },
    });

    if (existingUser.tenantId) {
      await this.auditService.log({
        tenantId: existingUser.tenantId,
        userId: currentUser.id,
        action: 'USER_PASSWORD_CHANGED',
        entity: 'User',
        entityId: existingUser.id,
        payload: {
          targetUserEmail: existingUser.email,
          targetUserName: existingUser.name,
        },
      });
    }

    this.logger.log(`✔ Contraseña actualizada para el usuario ${existingUser.name} (${existingUser.email})`);

    return { message: 'Contraseña actualizada exitosamente' };
  }

  /**
   * Alterna el estado activo / inactivo de un usuario
   */
  async toggleStatus(id: string, currentUser: any) {
    if (currentUser.role !== Role.SUPER_ADMIN && currentUser.role !== Role.ADMIN) {
      throw new ForbiddenException('Solo administradores pueden alternar el estado de usuarios');
    }

    const existingUser = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existingUser) {
      throw new NotFoundException('Usuario no encontrado');
    }

    if (currentUser.role === Role.ADMIN && existingUser.tenantId !== currentUser.tenantId) {
      throw new ForbiddenException('No tienes permisos para modificar este usuario');
    }

    if (currentUser.id === id) {
      throw new BadRequestException('No puedes inactivar tu propia cuenta');
    }

    const newStatus = !existingUser.isActive;

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: { isActive: newStatus },
      select: USER_PUBLIC_SELECT,
    });

    if (existingUser.tenantId) {
      await this.auditService.log({
        tenantId: existingUser.tenantId,
        userId: currentUser.id,
        action: newStatus ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        entity: 'User',
        entityId: updatedUser.id,
        payload: {
          userName: updatedUser.name,
          userEmail: updatedUser.email,
          newStatus,
        },
      });
    }

    return updatedUser;
  }
}
