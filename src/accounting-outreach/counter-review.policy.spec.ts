import {
  MAX_MONTHLY_PAGES,
  reviewCounterValues,
} from './counter-review.policy';

describe('reviewCounterValues', () => {
  it('acepta el contador si no hay meses anteriores', () => {
    expect(reviewCounterValues({ values: [45320] })).toEqual({
      needsReview: false,
    });
  });

  it('acepta un contador mayor que el del mes anterior', () => {
    expect(
      reviewCounterValues({
        values: [46000],
        previous: { values: [45320], monthsAgo: 1 },
      }).needsReview,
    ).toBe(false);
  });

  it('deja para revisar un contador menor que el anterior', () => {
    expect(
      reviewCounterValues({
        values: [4532],
        previous: { values: [45320], monthsAgo: 1 },
      }),
    ).toEqual({
      needsReview: true,
      reason: 'Es menor que el contador anterior',
    });
  });

  it('deja para revisar un salto demasiado grande', () => {
    expect(
      reviewCounterValues({
        values: [45320 + MAX_MONTHLY_PAGES + 1],
        previous: { values: [45320], monthsAgo: 1 },
      }).reason,
    ).toBe('Es mucho mayor que el contador anterior');
  });

  it('permite un salto mayor si pasaron varios meses', () => {
    expect(
      reviewCounterValues({
        values: [45320 + MAX_MONTHLY_PAGES + 1],
        previous: { values: [45320], monthsAgo: 2 },
      }).needsReview,
    ).toBe(false);
  });

  it('compara cada máquina con su contador anterior más cercano', () => {
    expect(
      reviewCounterValues({
        values: [1200, 98700],
        previous: { values: [1000, 98000], monthsAgo: 1 },
      }).needsReview,
    ).toBe(false);
  });

  it('deja para revisar un mensaje que habla de un pago', () => {
    expect(
      reviewCounterValues({ values: [15000], text: 'Te pagué 15000 ayer' })
        .needsReview,
    ).toBe(true);
    expect(
      reviewCounterValues({ values: [25000], text: '$ 25.000' }).needsReview,
    ).toBe(true);
  });
});
