import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { assertCanDeleteUser, deletedUserEmail } from './user-deletion.policy';

const admin = { id: 'a1', role: Role.ADMIN, tenantId: 't1' };
const operator = (id: string) => ({ id, role: Role.OPERATOR, tenantId: 't1' });

describe('assertCanDeleteUser', () => {
  it('un administrador elimina a un operador de su empresa', () => {
    expect(() => assertCanDeleteUser(admin, operator('o1'), 0)).not.toThrow();
  });

  it('un operador con el permiso de usuarios también puede', () => {
    const manager = { ...operator('o2'), permissions: ['MANAGE_USERS_ROLES'] };

    expect(() => assertCanDeleteUser(manager, operator('o1'), 0)).not.toThrow();
  });

  it('sin el permiso de usuarios no puede', () => {
    expect(() =>
      assertCanDeleteUser(operator('o2'), operator('o1'), 0),
    ).toThrow(ForbiddenException);
  });

  it('nadie se elimina a sí mismo', () => {
    expect(() => assertCanDeleteUser(admin, { ...admin }, 3)).toThrow(
      BadRequestException,
    );
  });

  it('no elimina usuarios de otra empresa', () => {
    expect(() =>
      assertCanDeleteUser(admin, { ...operator('o1'), tenantId: 't2' }, 0),
    ).toThrow(ForbiddenException);
  });

  it('el superadmin no se elimina desde acá', () => {
    const superAdmin = { id: 's1', role: Role.SUPER_ADMIN, tenantId: null };

    expect(() => assertCanDeleteUser(admin, superAdmin, 0)).toThrow(
      ForbiddenException,
    );
  });

  it('a un administrador solo lo elimina otro administrador, y nunca al último', () => {
    const otherAdmin = { id: 'a2', role: Role.ADMIN, tenantId: 't1' };
    const manager = { ...operator('o2'), permissions: ['MANAGE_USERS_ROLES'] };

    expect(() => assertCanDeleteUser(manager, otherAdmin, 2)).toThrow(
      ForbiddenException,
    );
    expect(() => assertCanDeleteUser(admin, otherAdmin, 1)).toThrow(
      BadRequestException,
    );
    expect(() => assertCanDeleteUser(admin, otherAdmin, 2)).not.toThrow();
  });

  it('libera el email original', () => {
    expect(deletedUserEmail('u-1')).toBe(
      'eliminado-u-1@usuario-eliminado.invalid',
    );
  });
});
