import { resolveJwtSecret } from './jwt-secret';

describe('resolveJwtSecret', () => {
  it.each([
    undefined,
    '',
    '   ',
    'super-secret-jwt-key-change-in-production',
    'change-this-secret-in-coolify',
    'tu-clave-secreta-jwt-super-segura',
  ])('en producción rechaza %p', (JWT_SECRET) => {
    expect(() =>
      resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET }),
    ).toThrow('JWT_SECRET');
  });

  it('en producción acepta un valor propio', () => {
    expect(
      resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'valor-propio' }),
    ).toBe('valor-propio');
  });

  it('en desarrollo permite que falte', () => {
    expect(resolveJwtSecret({ NODE_ENV: 'development' })).toBeTruthy();
  });
});
