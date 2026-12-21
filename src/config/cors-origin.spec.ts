import { corsOrigin, isAllowedOrigin } from './cors-origin';

const PANEL = 'https://helpdesk.helpcopies.com';

describe('isAllowedOrigin', () => {
  it('en producción acepta solo el panel', () => {
    const env = { NODE_ENV: 'production', CORS_ORIGINS: '' };
    expect(isAllowedOrigin(PANEL, env)).toBe(true);
    expect(isAllowedOrigin('https://evil.example', env)).toBe(false);
    expect(isAllowedOrigin(`${PANEL}.evil.example`, env)).toBe(false);
    expect(isAllowedOrigin('http://localhost:3000', env)).toBe(false);
  });

  it('respeta CORS_ORIGINS con varios valores', () => {
    const env = {
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://a.com/, https://b.com',
    };
    expect(isAllowedOrigin('https://a.com', env)).toBe(true);
    expect(isAllowedOrigin('https://b.com', env)).toBe(true);
    expect(isAllowedOrigin(PANEL, env)).toBe(false);
  });

  it('en desarrollo acepta localhost', () => {
    expect(
      isAllowedOrigin('http://localhost:3000', { NODE_ENV: 'development' }),
    ).toBe(true);
  });

  it('deja pasar pedidos sin Origin (webhook, monitor)', () => {
    const callback = jest.fn();
    corsOrigin(undefined, callback);
    expect(callback).toHaveBeenCalledWith(null, true);
  });
});
