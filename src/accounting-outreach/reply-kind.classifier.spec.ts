import { classifyAccountingReply } from './reply-kind.classifier';

describe('classifyAccountingReply', () => {
  it('detecta el contador escrito', () => {
    expect(classifyAccountingReply('El contador es 45.320')).toEqual({
      kind: 'COUNTER',
      counters: [45320],
    });
  });

  it('toma el contador del epígrafe de una foto', () => {
    expect(classifyAccountingReply('12004', 'image/jpeg')).toEqual({
      kind: 'COUNTER',
      counters: [12004],
    });
  });

  it('una foto sin epígrafe queda para revisar', () => {
    expect(
      classifyAccountingReply('[Imagen enviada por el cliente]', 'image/jpeg'),
    ).toEqual({ kind: 'MEDIA' });
  });

  it('no toma como contador los números del nombre de un archivo', () => {
    expect(
      classifyAccountingReply(
        '[Documento: IMG_20261223.pdf]',
        'application/pdf',
      ),
    ).toEqual({ kind: 'MEDIA' });
  });

  it('un video queda para revisar', () => {
    expect(classifyAccountingReply('[Video]', 'video/mp4')).toEqual({
      kind: 'MEDIA',
    });
  });

  it('texto sin número, audio o sticker es respuesta sin dato', () => {
    expect(classifyAccountingReply('Hola, ya te mando')).toEqual({
      kind: 'NO_DATA',
    });
    expect(classifyAccountingReply('[Audio]', 'audio/ogg')).toEqual({
      kind: 'NO_DATA',
    });
    expect(classifyAccountingReply('[Sticker]', 'image/webp')).toEqual({
      kind: 'NO_DATA',
    });
  });
});
