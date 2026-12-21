import { DatabaseSeederService } from './database-seeder.service';

jest.mock('../agents/agents.helper', () => ({
  ensureDefaultTechnicalAgent: jest.fn().mockResolvedValue(null),
}));

describe('DatabaseSeederService: usuarios base', () => {
  const originalEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  const run = async (nodeEnv: string) => {
    process.env.NODE_ENV = nodeEnv;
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

  it('en desarrollo crea el superadmin y el admin', async () => {
    expect((await run('development')).create).toHaveBeenCalledTimes(2);
  });
});
