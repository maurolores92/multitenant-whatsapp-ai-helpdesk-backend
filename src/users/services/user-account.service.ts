import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AgentArea, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CreateUserDto } from '../dto/create-user.dto';
import { UpdateUserDto } from '../dto/update-user.dto';
import { normalizeAreasForRole } from '../../auth/area-access.helper';
import {
  resolveEffectivePermissions,
  syncUserPermissions,
} from '../../auth/permissions.helper';
import { USER_PUBLIC_SELECT } from '../user-public-select.constant';
import { assertCanManageUsers } from '../user-management.policy';

/**
 * Alta y edición de cuentas de usuario: rol, módulos (áreas) y permisos.
 * Es la única vía de escritura de usuarios (la usan /users y /tenants/:id/users).
 */
@Injectable()
export class UserAccountService {
  private readonly logger = new Logger(UserAccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(dto: CreateUserDto, currentUser: any) {
    assertCanManageUsers(
      currentUser,
      'Solo administradores pueden dar de alta nuevos usuarios',
    );

    const isSuperAdmin = currentUser.role === Role.SUPER_ADMIN;
    const targetTenantId = isSuperAdmin
      ? dto.tenantId || currentUser.tenantId
      : currentUser.tenantId;

    if (!targetTenantId) {
      throw new BadRequestException(
        'Se requiere una compañía válida para dar de alta al usuario',
      );
    }
    if (!isSuperAdmin && dto.role === Role.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Solo el Superadministrador puede asignar el rol SUPER_ADMIN',
      );
    }

    const email = dto.email.toLowerCase().trim();
    await this.assertEmailAvailable(email);

    const newUser = await this.prisma.user.create({
      data: {
        tenantId: targetTenantId,
        name: dto.name.trim(),
        email,
        password: await this.hashPassword(dto.password),
        role: dto.role,
        areas:
          dto.role === Role.SUPER_ADMIN
            ? []
            : normalizeAreasForRole(dto.role, dto.areas),
        isActive: true,
      },
      select: USER_PUBLIC_SELECT,
    });

    const result = await this.applyPermissions(newUser, dto.permissions);

    await this.auditService.log({
      tenantId: targetTenantId,
      userId: currentUser.id,
      action: 'USER_CREATED',
      entity: 'User',
      entityId: newUser.id,
      payload: {
        userName: newUser.name,
        userEmail: newUser.email,
        role: newUser.role,
        areas: newUser.areas,
        permissions: result.permissions,
      },
    });

    this.logger.log(
      `✔ Usuario creado: ${newUser.name} (${newUser.email}) con rol ${newUser.role}`,
    );

    return result;
  }

  async update(id: string, dto: UpdateUserDto, currentUser: any) {
    assertCanManageUsers(
      currentUser,
      'Solo administradores pueden modificar usuarios',
    );

    const existingUser = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existingUser) {
      throw new NotFoundException('Usuario no encontrado');
    }

    this.assertCanEditUser(existingUser, dto, currentUser);

    const dataToUpdate = await this.buildUpdateData(
      existingUser,
      dto,
      currentUser,
    );

    const updatedUser = await this.prisma.user.update({
      where: { id },
      data: dataToUpdate,
      select: USER_PUBLIC_SELECT,
    });

    if (dto.useCustomPermissions === false && !Array.isArray(dto.permissions)) {
      await this.prisma.userPermission.deleteMany({ where: { userId: id } });
    }

    const result = await this.applyPermissions(updatedUser, dto.permissions);

    if (existingUser.tenantId) {
      await this.auditService.log({
        tenantId: existingUser.tenantId,
        userId: currentUser.id,
        action: 'USER_UPDATED',
        entity: 'User',
        entityId: id,
        payload: {
          updatedFields: Object.keys(dataToUpdate),
          userName: updatedUser.name,
          userEmail: updatedUser.email,
          role: updatedUser.role,
          areas: updatedUser.areas,
          isActive: updatedUser.isActive,
          permissions: result.permissions,
        },
      });
    }

    this.logger.log(
      `✔ Usuario actualizado: ${updatedUser.name} (${updatedUser.email})`,
    );

    return result;
  }

  private assertCanEditUser(
    existingUser: { tenantId: string | null; role: Role },
    dto: UpdateUserDto,
    currentUser: any,
  ) {
    const isSuperAdmin = currentUser.role === Role.SUPER_ADMIN;

    if (!isSuperAdmin && existingUser.tenantId !== currentUser.tenantId) {
      throw new ForbiddenException(
        'No tienes permisos para modificar usuarios de otra compañía',
      );
    }
    if (existingUser.role === Role.SUPER_ADMIN && !isSuperAdmin) {
      throw new ForbiddenException(
        'Solo un Superadministrador puede modificar a otro Superadministrador',
      );
    }
    if (
      existingUser.role === Role.SUPER_ADMIN &&
      dto.role &&
      dto.role !== Role.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'No se puede cambiar el rol de un usuario Superadministrador',
      );
    }
    if (dto.role === Role.SUPER_ADMIN && !isSuperAdmin) {
      throw new ForbiddenException(
        'No tienes permisos para asignar el rol SUPER_ADMIN',
      );
    }
    if (dto.role && dto.role !== Role.SUPER_ADMIN && !existingUser.tenantId) {
      throw new BadRequestException(
        'Un usuario sin compañía asociada solo puede tener rol SUPER_ADMIN',
      );
    }
  }

  private async buildUpdateData(
    existingUser: { id: string; email: string; role: Role; areas: AgentArea[] },
    dto: UpdateUserDto,
    currentUser: any,
  ): Promise<Prisma.UserUpdateInput> {
    const data: Prisma.UserUpdateInput = {};

    if (dto.name?.trim()) {
      data.name = dto.name.trim();
    }

    const email = dto.email?.toLowerCase().trim();
    if (email && email !== existingUser.email) {
      await this.assertEmailAvailable(email);
      data.email = email;
    }

    if (dto.role) {
      data.role = dto.role;
    }

    const nextRole = dto.role ?? existingUser.role;
    const touchesAccess = dto.role !== undefined || dto.areas !== undefined;
    if (touchesAccess && nextRole !== Role.SUPER_ADMIN) {
      data.areas = {
        set: normalizeAreasForRole(nextRole, dto.areas ?? existingUser.areas),
      };
    }

    if (typeof dto.isActive === 'boolean') {
      if (currentUser.id === existingUser.id && !dto.isActive) {
        throw new BadRequestException(
          'No puedes inactivar tu propia cuenta de usuario',
        );
      }
      data.isActive = dto.isActive;
    }

    if (dto.useCustomPermissions === false) {
      data.useCustomPermissions = false;
    }

    return data;
  }

  /** Aplica permisos personalizados (si vienen) y devuelve el usuario con sus permisos efectivos. */
  private async applyPermissions<
    T extends { id: string; role: Role; useCustomPermissions: boolean },
  >(user: T, permissions?: string[]) {
    let useCustomPermissions = user.useCustomPermissions;

    if (Array.isArray(permissions) && user.role !== Role.SUPER_ADMIN) {
      await syncUserPermissions(this.prisma, user.id, permissions);
      useCustomPermissions = true;
    }

    const effectivePermissions = await resolveEffectivePermissions(
      this.prisma,
      { ...user, useCustomPermissions },
    );

    return { ...user, useCustomPermissions, permissions: effectivePermissions };
  }

  private async assertEmailAvailable(email: string) {
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        `El correo electrónico '${email}' ya está registrado en el sistema`,
      );
    }
  }

  private async hashPassword(password: string) {
    const salt = await bcrypt.genSalt(10);
    return bcrypt.hash(password, salt);
  }
}
