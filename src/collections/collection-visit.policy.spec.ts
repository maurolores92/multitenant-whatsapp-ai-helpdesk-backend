import {
  extractCollectionVisit,
  nextCollectionDays,
  parsePaymentMethod,
  validateCollectionVisit,
} from './collection-visit.policy';

// Hora argentina (UTC-3)
const at = (date: string, time: string) =>
  new Date(`${date}T${time}:00.000-03:00`);
const context = (now: Date) => ({
  now,
  balance: 320000,
  fiscalAddress: 'JUJUY 1315',
});
const request = {
  date: '2026-12-30',
  timeFrom: '09:00',
  timeTo: '12:00',
  contactName: 'Laura',
  paymentMethod: 'Efectivo',
};
const monday = at('2026-12-28', '10:00');

describe('extractCollectionVisit', () => {
  it('saca la marca con su JSON aunque haya llaves dentro de los textos', () => {
    const result = extractCollectionVisit(
      'Queda agendada.\nCOLLECTION_VISIT_JSON:{"date":"2026-12-30","notes":"tocar timbre {B}"}',
    );

    expect(result.text).toBe('Queda agendada.');
    expect(result.request).toEqual({
      date: '2026-12-30',
      notes: 'tocar timbre {B}',
    });
    expect(result.malformed).toBe(false);
  });

  it('nunca deja la marca en el texto, aunque el JSON esté mal', () => {
    const result = extractCollectionVisit(
      'Listo.\nCOLLECTION_VISIT_JSON:{"date": 2026-12-30\nGracias',
    );

    expect(result.text).not.toContain('COLLECTION_VISIT_JSON');
    expect(result.request).toBeNull();
    expect(result.malformed).toBe(true);
  });

  it('sin marca devuelve el texto tal cual', () => {
    expect(extractCollectionVisit('Hola')).toEqual({
      text: 'Hola',
      request: null,
      malformed: false,
    });
  });
});

describe('validateCollectionVisit', () => {
  it('acepta una visita dentro del horario y completa lo que falta con el saldo y el domicilio fiscal', () => {
    const result = validateCollectionVisit(request, context(monday));

    expect(result).toEqual({
      ok: true,
      visit: {
        scheduledDate: new Date('2026-12-30T00:00:00.000Z'),
        timeFrom: '09:00',
        timeTo: '12:00',
        address: 'JUJUY 1315',
        contactName: 'Laura',
        contactPhone: null,
        paymentMethod: 'CASH',
        amount: 320000,
        notes: null,
      },
    });
  });

  it.each([
    [{ date: '2026-12-27' }, 'ya pasó'],
    [{ date: '2027-01-02' }, 'lunes a viernes'],
    [{ date: '2027-03-01' }, '30 días'],
    [{ date: '30/12/2026' }, 'fecha válida'],
    [{ timeFrom: '07:00' }, 'fuera del horario'],
    [{ timeTo: '19:00' }, 'fuera del horario'],
    [{ timeFrom: '12:00', timeTo: '09:00' }, 'no es válida'],
    [{ paymentMethod: 'bitcoin' }, 'forma de pago'],
    [{ contactName: ' ' }, 'persona que atiende'],
    [{ amount: 320001 }, 'supera el saldo'],
    [{ amount: 0 }, 'no es válido'],
  ])('rechaza %o', (overrides, reason) => {
    const result = validateCollectionVisit(
      { ...request, ...overrides },
      context(monday),
    );

    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(reason);
  });

  it('hoy solo si la franja termina al menos una hora después de ahora', () => {
    const today = {
      ...request,
      date: '2026-12-28',
      timeFrom: '14:00',
      timeTo: '18:00',
    };

    expect(
      validateCollectionVisit(today, context(at('2026-12-28', '16:30'))).ok,
    ).toBe(true);
    expect(
      validateCollectionVisit(today, context(at('2026-12-28', '17:30'))).ok,
    ).toBe(false);
  });

  it('acepta un pago parcial y no registra visitas a clientes sin saldo', () => {
    const partial = validateCollectionVisit(
      { ...request, amount: '100000.50' },
      context(monday),
    );
    expect(partial.ok && partial.visit.amount).toBe(100000.5);

    expect(
      validateCollectionVisit(request, { ...context(monday), balance: 0 }).ok,
    ).toBe(false);
  });
});

describe('nextCollectionDays', () => {
  it('saltea el fin de semana y no ofrece hoy si ya casi cerró el horario', () => {
    expect(
      nextCollectionDays(at('2027-01-01', '10:00'), 2).map((day) => day.date),
    ).toEqual(['2027-01-01', '2027-01-04']);
    expect(nextCollectionDays(at('2026-12-28', '17:30'), 1)[0]).toEqual({
      date: '2026-12-29',
      label: 'martes 29/12/2026',
    });
  });
});

describe('parsePaymentMethod', () => {
  it('entiende la forma de pago en español, con o sin tildes y mayúsculas', () => {
    expect(parsePaymentMethod('Transferencia')).toBe('TRANSFER');
    expect(parsePaymentMethod('CHEQUE')).toBe('CHECK');
    expect(parsePaymentMethod('tarjeta')).toBeNull();
  });
});
