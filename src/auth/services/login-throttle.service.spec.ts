import {
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthController } from '../auth.controller';
import {
  LOGIN_WINDOW_MS,
  LoginThrottleService,
  MAX_ATTEMPTS_PER_ACCOUNT,
  MAX_ATTEMPTS_PER_IP,
} from './login-throttle.service';

const EMAIL = 'ana@empresa.com';
const NOW = 1_000_000;
const times = (count: number, fn: (i: number) => void) =>
  Array.from({ length: count }, (_, i) => i).forEach(fn);

describe('LoginThrottleService', () => {
  let throttle: LoginThrottleService;

  beforeEach(() => {
    throttle = new LoginThrottleService();
  });

  it('corta por cuenta aunque cada intento venga de otra IP', () => {
    times(MAX_ATTEMPTS_PER_ACCOUNT, (i) =>
      throttle.consume(`45.1.2.${i + 1}`, EMAIL, NOW),
    );
    expect(() =>
      throttle.consume('45.9.9.9', ' ANA@empresa.com ', NOW),
    ).toThrow('Demasiados intentos');
    expect(() =>
      throttle.consume('45.9.9.9', 'otra@empresa.com', NOW),
    ).not.toThrow();
  });

  it('corta por IP aunque cada intento sea contra otra cuenta', () => {
    times(MAX_ATTEMPTS_PER_IP, (i) =>
      throttle.consume('45.1.2.3', `u${i}@empresa.com`, NOW),
    );
    expect(() => throttle.consume('45.1.2.3', EMAIL, NOW)).toThrow(
      'Demasiados intentos',
    );
    expect(() => throttle.consume('45.1.2.4', EMAIL, NOW)).not.toThrow();
  });

  it('vuelve a permitir al vencer la ventana', () => {
    times(MAX_ATTEMPTS_PER_ACCOUNT, () =>
      throttle.consume('45.1.2.3', EMAIL, NOW),
    );
    expect(() =>
      throttle.consume('45.1.2.3', EMAIL, NOW + LOGIN_WINDOW_MS),
    ).not.toThrow();
  });

  it('un atacante no deja afuera al usuario en su IP habitual', () => {
    throttle.consume('190.1.1.1', EMAIL, NOW);
    throttle.recordSuccess('190.1.1.1', EMAIL, NOW);
    times(MAX_ATTEMPTS_PER_ACCOUNT, () =>
      throttle.consume('45.1.2.3', EMAIL, NOW),
    );
    expect(() => throttle.consume('45.1.2.3', EMAIL, NOW)).toThrow();
    expect(() => throttle.consume('190.1.1.1', EMAIL, NOW)).not.toThrow();
  });

  it('no agrupa a todos los usuarios bajo la IP interna de un proxy', () => {
    times(MAX_ATTEMPTS_PER_IP + 1, (i) =>
      throttle.consume('10.0.0.5', `u${i}@empresa.com`, NOW),
    );
    expect(() => throttle.consume('10.0.0.5', EMAIL, NOW)).not.toThrow();
  });
});

describe('AuthController.login con límite de intentos', () => {
  const request = { headers: { 'x-forwarded-for': '45.1.2.3' } };
  const dto = { email: EMAIL, password: 'x' };
  const setup = (login: jest.Mock) =>
    new AuthController(
      { login } as any,
      { recordLoginSuccess: jest.fn(), recordLoginFailure: jest.fn() } as any,
      new LoginThrottleService(),
    );

  it('una ráfaga en paralelo no supera el límite', async () => {
    const login = jest.fn().mockRejectedValue(new UnauthorizedException());
    const controller = setup(login);
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () => controller.login(dto, '', request)),
    );
    expect(login).toHaveBeenCalledTimes(MAX_ATTEMPTS_PER_ACCOUNT);
    expect((results[49] as PromiseRejectedResult).reason.getStatus()).toBe(429);
  });

  it('los errores del servidor y los logins correctos no gastan intentos', async () => {
    const login = jest
      .fn()
      .mockRejectedValue(new InternalServerErrorException());
    const controller = setup(login);
    for (let i = 0; i < 20; i += 1) {
      await expect(controller.login(dto, '', request)).rejects.toThrow(
        InternalServerErrorException,
      );
    }
    login.mockResolvedValue({ user: { role: 'ADMIN' } });
    for (let i = 0; i < 40; i += 1) await controller.login(dto, '', request);
    expect(login).toHaveBeenCalledTimes(60);
  });
});
