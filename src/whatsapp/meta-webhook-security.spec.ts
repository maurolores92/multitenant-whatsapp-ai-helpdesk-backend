import { createHmac } from 'crypto';
import {
  isValidMetaSignature,
  matchesVerifyToken,
} from './meta-webhook-security';

const APP_SECRET = 'app-secret-de-prueba';
const sign = (body: Buffer, secret = APP_SECRET) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('isValidMetaSignature', () => {
  const rawBody = Buffer.from(
    '{"object":"whatsapp_business_account","entry":[]}',
  );

  it('debe aceptar un cuerpo firmado con el App Secret', () => {
    const header = sign(rawBody);

    const result = isValidMetaSignature(rawBody, header, APP_SECRET);

    expect(result).toBe(true);
  });

  it('debe aceptar la firma aunque venga en mayúsculas', () => {
    const header = `sha256=${sign(rawBody).slice('sha256='.length).toUpperCase()}`;

    const result = isValidMetaSignature(rawBody, header, APP_SECRET);

    expect(result).toBe(true);
  });

  it('debe rechazar un cuerpo modificado después de firmarse', () => {
    const header = sign(rawBody);
    const tampered = Buffer.from(
      '{"object":"whatsapp_business_account","entry":[{}]}',
    );

    const result = isValidMetaSignature(tampered, header, APP_SECRET);

    expect(result).toBe(false);
  });

  it('debe rechazar una firma hecha con otro secreto', () => {
    const header = sign(rawBody, 'otro-secreto');

    const result = isValidMetaSignature(rawBody, header, APP_SECRET);

    expect(result).toBe(false);
  });

  it.each([
    ['sin encabezado', undefined],
    ['sin prefijo sha256=', 'abc123'],
    ['con largo distinto', 'sha256=abc'],
  ])('debe rechazar una firma %s', (_case, header) => {
    const result = isValidMetaSignature(rawBody, header, APP_SECRET);

    expect(result).toBe(false);
  });

  it('debe rechazar si no hay cuerpo crudo o no hay secreto', () => {
    const header = sign(rawBody);

    const withoutBody = isValidMetaSignature(undefined, header, APP_SECRET);
    const withoutSecret = isValidMetaSignature(rawBody, header, '');

    expect(withoutBody).toBe(false);
    expect(withoutSecret).toBe(false);
  });
});

describe('matchesVerifyToken', () => {
  it('debe aceptar el modo subscribe con el token configurado', () => {
    const result = matchesVerifyToken('subscribe', 'token-ok', 'token-ok');

    expect(result).toBe(true);
  });

  it.each([
    ['token incorrecto', 'subscribe', 'otro', 'token-ok'],
    ['modo distinto de subscribe', 'unsubscribe', 'token-ok', 'token-ok'],
    ['token vacío recibido', 'subscribe', undefined, 'token-ok'],
    ['token configurado vacío', 'subscribe', '', ''],
  ])('debe rechazar con %s', (_case, mode, received, expected) => {
    const result = matchesVerifyToken(mode, received, expected);

    expect(result).toBe(false);
  });
});
