import { readErpConnection } from './erp-connection.config';

describe('readErpConnection', () => {
  it('toma URL y clave de las variables de entorno', () => {
    expect(
      readErpConnection({
        ERP_BASE_URL: ' https://api.helpcopies.com/api ',
        ERP_SYNC_API_KEY: 'clave',
      }),
    ).toEqual({
      baseUrl: 'https://api.helpcopies.com/api',
      apiKey: 'clave',
      missing: [],
    });
  });

  it('informa qué variables faltan', () => {
    expect(readErpConnection({ ERP_SYNC_API_KEY: '  ' }).missing).toEqual([
      'ERP_BASE_URL',
      'ERP_SYNC_API_KEY',
    ]);
  });
});
