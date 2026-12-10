import { createHmac } from 'crypto';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetaWebhookSignatureGuard } from './meta-webhook-signature.guard';

const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
const signatureFor = (secret: string) =>
  `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;

const buildContext = (signature?: string) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({
        rawBody,
        ip: '203.0.113.10',
        header: (name: string) =>
          name === 'x-hub-signature-256' ? signature : undefined,
      }),
    }),
  }) as unknown as ExecutionContext;

const buildGuard = (appSecret: string) =>
  new MetaWebhookSignatureGuard({
    get: jest.fn().mockReturnValue(appSecret),
  } as unknown as ConfigService);

describe('MetaWebhookSignatureGuard', () => {
  it('debe dejar pasar un aviso firmado por Meta', () => {
    const guard = buildGuard('secreto-app');

    const result = guard.canActivate(buildContext(signatureFor('secreto-app')));

    expect(result).toBe(true);
  });

  it('debe rechazar un aviso sin firma', () => {
    const guard = buildGuard('secreto-app');

    const act = () => guard.canActivate(buildContext(undefined));

    expect(act).toThrow(UnauthorizedException);
  });

  it('debe rechazar un aviso firmado con otro secreto', () => {
    const guard = buildGuard('secreto-app');

    const act = () =>
      guard.canActivate(buildContext(signatureFor('secreto-falso')));

    expect(act).toThrow(UnauthorizedException);
  });

  it('debe rechazar todo si META_APP_SECRET no está configurado', () => {
    const guard = buildGuard('');

    const act = () => guard.canActivate(buildContext(signatureFor('')));

    expect(act).toThrow(UnauthorizedException);
  });
});
