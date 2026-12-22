import { readBaseUsersPassword } from './base-users-password';

describe('readBaseUsersPassword', () => {
  it('usa SEED_ADMIN_PASSWORD fuera de producción', () => {
    expect(
      readBaseUsersPassword({
        NODE_ENV: 'development',
        SEED_ADMIN_PASSWORD: ' clave-local ',
      }),
    ).toBe('clave-local');
  });

  it.each([undefined, '', '   '])(
    'devuelve null si la variable es %p',
    (SEED_ADMIN_PASSWORD) => {
      expect(
        readBaseUsersPassword({ NODE_ENV: 'development', SEED_ADMIN_PASSWORD }),
      ).toBeNull();
    },
  );

  it('nunca devuelve una contraseña en producción', () => {
    expect(
      readBaseUsersPassword({
        NODE_ENV: 'production',
        SEED_ADMIN_PASSWORD: 'clave-local',
      }),
    ).toBeNull();
  });
});
