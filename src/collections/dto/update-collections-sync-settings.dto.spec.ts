import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateCollectionsSyncSettingsDto } from './update-collections-sync-settings.dto';

const errorsFor = (body: object) =>
  validateSync(plainToInstance(UpdateCollectionsSyncSettingsDto, body)).map(
    (error) => error.property,
  );

describe('UpdateCollectionsSyncSettingsDto', () => {
  it('acepta una hora HH:mm y el interruptor', () => {
    expect(errorsFor({ autoSyncEnabled: false, syncTime: '23:45' })).toEqual(
      [],
    );
  });

  it('rechaza horas inválidas y valores que no son booleanos', () => {
    expect(errorsFor({ syncTime: '24:00' })).toEqual(['syncTime']);
    expect(errorsFor({ syncTime: '6:00' })).toEqual(['syncTime']);
    expect(errorsFor({ autoSyncEnabled: 'sí' })).toEqual(['autoSyncEnabled']);
  });
});
