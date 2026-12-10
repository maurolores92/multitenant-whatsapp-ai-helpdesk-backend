import { createHmac } from 'crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { MetaWebhookSignatureGuard } from './guards/meta-webhook-signature.guard';
import { WebhookLineResolver } from './services/webhook-line.resolver';
import { ChatService } from '../chat/chat.service';
import { MetaCloudApiService } from './providers/meta-cloud-api.service';
import { MessageDeliveryStatusService } from '../chat/services/message-delivery-status.service';

const APP_SECRET = 'secreto-de-la-app';
const sign = (payload: string, secret = APP_SECRET) =>
  `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`;

/**
 * Prueba HTTP real: confirma que la app (configurada como en main.ts, con rawBody y el body parser JSON)
 * entrega el cuerpo crudo al guard y que la firma se valida sobre los bytes tal cual los manda Meta.
 */
describe('Webhook de Meta: verificación de firma por HTTP', () => {
  let app: NestExpressApplication;
  const lineResolver = { resolve: jest.fn().mockResolvedValue(null) };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [WhatsAppWebhookController],
      providers: [
        MetaWebhookSignatureGuard,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'META_APP_SECRET' ? APP_SECRET : ''),
          },
        },
        { provide: WebhookLineResolver, useValue: lineResolver },
        { provide: ChatService, useValue: {} },
        { provide: MetaCloudApiService, useValue: {} },
        { provide: MessageDeliveryStatusService, useValue: {} },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    app.useBodyParser('json', { limit: '10mb' });
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    lineResolver.resolve.mockClear();
  });

  // Espacios y orden de claves propios: si se firmara el JSON re-serializado, la firma no coincidiría
  const payload =
    '{ "object": "whatsapp_business_account",  "entry": [ { "changes": [ { "value": { "messaging_product": "whatsapp", "metadata": { "phone_number_id": "123" } } } ] } ] }';

  it('debe aceptar y procesar un aviso firmado por Meta', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/whatsapp/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', sign(payload))
      .send(payload);

    expect(response.status).toBe(200);
    expect(lineResolver.resolve).toHaveBeenCalledWith('123');
  });

  it('debe rechazar con 401 un aviso sin firma, sin procesarlo', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/whatsapp/webhook')
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(response.status).toBe(401);
    expect(lineResolver.resolve).not.toHaveBeenCalled();
  });

  it('debe rechazar con 401 un aviso firmado con otro secreto', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/whatsapp/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', sign(payload, 'secreto-falso'))
      .send(payload);

    expect(response.status).toBe(401);
    expect(lineResolver.resolve).not.toHaveBeenCalled();
  });
});
