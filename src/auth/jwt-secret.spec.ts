import { resolveJwtSecret } from './jwt-secret';

describe('resolveJwtSecret', () => {
  it.each(['production', 'development', undefined])(
    'en %p rechaza que falte o que tenga un valor de ejemplo',
    (NODE_ENV) => {
      const invalid = [
        undefined,
        '',
        '   ',
        'super-secret-jwt-key-change-in-production',
        'change-this-secret-in-coolify',
        'tu-clave-secreta-jwt-super-segura',
      ];

      for (const JWT_SECRET of invalid) {
        expect(() => resolveJwtSecret({ NODE_ENV, JWT_SECRET })).toThrow(
          'JWT_SECRET',
        );
      }
    },
  );

  it('acepta un valor propio y le quita los espacios', () => {
    expect(
      resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: ' valor-propio ' }),
    ).toBe('valor-propio');
  });
});
