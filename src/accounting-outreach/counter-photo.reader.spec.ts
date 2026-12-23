import { parseCounterReading } from './counter-photo.reader';

describe('parseCounterReading', () => {
  it('lee los contadores del JSON', () => {
    expect(parseCounterReading('{"counters":[45320, 98551]}')).toEqual([
      45320, 98551,
    ]);
  });

  it('acepta números escritos como texto con separador de miles', () => {
    expect(parseCounterReading('{"counters":["45.320"]}')).toEqual([45320]);
  });

  it('tolera texto alrededor del JSON', () => {
    expect(parseCounterReading('Listo: {"counters":[850]} ')).toEqual([850]);
  });

  it('descarta valores inválidos y repetidos', () => {
    expect(
      parseCounterReading('{"counters":[0, -5, 1.5, 45320, 45320, "abc"]}'),
    ).toEqual([45320]);
  });

  it('devuelve vacío si no hay JSON o no se leyó nada', () => {
    expect(parseCounterReading('No se ve el contador')).toEqual([]);
    expect(parseCounterReading('{"counters":[]}')).toEqual([]);
    expect(parseCounterReading('{roto')).toEqual([]);
  });
});
