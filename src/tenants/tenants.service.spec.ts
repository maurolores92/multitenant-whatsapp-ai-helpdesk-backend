import { TenantsService } from './tenants.service';

describe('TenantsService', () => {
  const SECRETS = {
    whatsappAccessToken: true,
    geminiApiKey: true,
    whatsappQr: true,
  };

  it('nunca pide a la base las credenciales de la empresa', async () => {
    const tenant = {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ id: 't1', users: [] }),
    };
    const service = new TenantsService({ tenant } as any);

    await service.findAll();
    await service.findOne('t1');

    for (const query of [tenant.findMany, tenant.findUnique]) {
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ omit: SECRETS }),
      );
    }
  });
});
