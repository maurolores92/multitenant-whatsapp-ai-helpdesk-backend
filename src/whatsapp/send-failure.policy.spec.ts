import { classifySendFailure } from './send-failure.policy';

describe('classifySendFailure', () => {
  const metaError = (status: number, code: number) => ({
    response: { status, data: { error: { code } } },
  });

  it.each([
    ['WhatsApp saturado', metaError(400, 130429)],
    ['falla interna de Meta', metaError(500, 131000)],
    ['demasiados pedidos', { response: { status: 429 } }],
    ['sin conexión', { code: 'ENOTFOUND' }],
    ['no llegó a conectar', { code: 'ETIMEDOUT', syscall: 'connect' }],
  ])('debe reintentar una falla pasajera (%s)', (_, error) => {
    const result = classifySendFailure(error);

    expect(result).toBe('TRANSIENT');
  });

  it.each([
    ['número inválido', metaError(400, 131026)],
    ['fuera de las 24 h', metaError(400, 131047)],
    ['token vencido', metaError(401, 190)],
  ])('no debe reintentar un rechazo definitivo (%s)', (_, error) => {
    const result = classifySendFailure(error);

    expect(result).toBe('REJECTED');
  });

  it.each([
    ['se cortó la espera', { code: 'ECONNABORTED' }],
    ['se cortó la conexión', { code: 'ECONNRESET' }],
    ['error de un intermediario', { response: { status: 502 } }],
  ])('debe marcar como incierto si pudo haber salido (%s)', (_, error) => {
    const result = classifySendFailure(error);

    expect(result).toBe('UNCERTAIN');
  });
});
