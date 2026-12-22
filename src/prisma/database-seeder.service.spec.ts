import { DatabaseSeederService } from './database-seeder.service';

jest.mock('../agents/agents.helper', () => ({
  ensureDefaultTechnicalAgent: jest.fn().mockResolvedValue(null),
}));

describe('DatabaseSeederService: usuarios base', () => {
  const originalEnv = process.env;
  afterEach(() => {
    process.env = originalEnv;
  });

  const run = async (nodeEnv: string, seedPassword = 'clave-de-prueba') => {
    process.env = {
      ...originalEnv,
      NODE_ENV: nodeEnv,
      SEED_ADMIN_PASSWORD: seedPassword,
    };
    const user = {
      updateMany: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ email: 'x' }),
    };
    const tenant = {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 't1', isSystem: true, isActive: true }),
      updateMany: jest.fn(),
    };
    await new DatabaseSeederService({
      user,
      tenant,
    } as any).seedDefaultTenantAndUsers();
    return user;
  };

  it('en producción no crea usuarios aunque falten los administradores', async () => {
    expect((await run('production')).create).not.toHaveBeenCalled();
  });

  it('en desarrollo no crea usuarios si falta SEED_ADMIN_PASSWORD', async () => {
    expect((await run('development', '')).create).not.toHaveBeenCalled();
  });

  it('en desarrollo crea el superadmin y el admin', async () => {
    expect((await run('development')).create).toHaveBeenCalledTimes(2);
  });
});
