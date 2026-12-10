import { AgentArea } from '@prisma/client';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { WebhookLineResolver } from './services/webhook-line.resolver';
import { ChatService } from '../chat/chat.service';
import { MetaCloudApiService } from './providers/meta-cloud-api.service';
import { MessageDeliveryStatusService } from '../chat/services/message-delivery-status.service';

const VERIFY_TOKEN = 'token-de-verificacion';

describe('WhatsAppWebhookController', () => {
  const buildController = (verifyToken = VERIFY_TOKEN) => {
    const lineResolver = {
      resolve: jest.fn().mockResolvedValue({
        tenant: { id: 'tenant-1', isActive: true },
        agent: {
          id: 'agent-1',
          name: 'Servicio Técnico',
          area: AgentArea.TECHNICAL_SERVICE,
          isActive: true,
        },
      }),
    };

    const chatService = {
      handleIncomingCustomerMessage: jest.fn(),
      handleOutgoingEchoMessage: jest.fn(),
    };

    const metaCloudApiService = {
      downloadMedia: jest.fn(),
    };

    const deliveryStatus = {
      apply: jest.fn(),
    };

    const configService = {
      get: jest.fn().mockReturnValue(verifyToken),
    };

    const controller = new WhatsAppWebhookController(
      configService as unknown as ConfigService,
      lineResolver as unknown as WebhookLineResolver,
      chatService as unknown as ChatService,
      metaCloudApiService as unknown as MetaCloudApiService,
      deliveryStatus as unknown as MessageDeliveryStatusService,
    );

    const status = jest.fn().mockReturnThis();
    const send = jest.fn();
    const res = { status, send } as unknown as Response;

    return {
      controller,
      chatService,
      metaCloudApiService,
      lineResolver,
      res,
      status,
      send,
    };
  };

  it('debe responder el challenge cuando Meta verifica con el token configurado', () => {
    const { controller, res, send } = buildController();

    controller.verifyWebhook('subscribe', VERIFY_TOKEN, 'challenge-123', res);

    expect(send).toHaveBeenCalledWith('challenge-123');
  });

  it('debe rechazar la verificación con un token incorrecto', () => {
    const { controller, res } = buildController();

    const act = () =>
      controller.verifyWebhook(
        'subscribe',
        'token-falso',
        'challenge-123',
        res,
      );

    expect(act).toThrow(ForbiddenException);
  });

  it('debe rechazar la verificación si no hay token configurado, sin usar uno por defecto', () => {
    const { controller, res } = buildController('');

    const act = () =>
      controller.verifyWebhook(
        'subscribe',
        'meta_webhook_verify_token_whatsapp_crm',
        'challenge-123',
        res,
      );

    expect(act).toThrow(ForbiddenException);
  });

  it('debe descartar los mensajes de un número que no pertenece a ninguna línea', async () => {
    const { controller, chatService, lineResolver, res, status } =
      buildController();
    lineResolver.resolve.mockResolvedValue(null);

    await controller.handleWebhookEvent(
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: 'phone-id-ajeno' },
                  messages: [
                    {
                      from: '5492235551111',
                      id: 'wamid.1',
                      type: 'text',
                      text: { body: 'Hola' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      res,
    );

    expect(chatService.handleIncomingCustomerMessage).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(200);
  });

  it('debe sincronizar mensajes enviados desde la app móvil vía smb_message_echoes', async () => {
    const { controller, chatService, res } = buildController();

    await controller.handleWebhookEvent(
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'smb_message_echoes',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: 'phone-id-1' },
                  contacts: [
                    { wa_id: '5492235551111', profile: { name: 'Juan Pérez' } },
                  ],
                  message_echoes: [
                    {
                      from: '5492234000000',
                      to: '5492235551111',
                      id: 'wamid.echo.1',
                      type: 'text',
                      text: { body: 'Hola Juan, te escribo desde el celular' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      res,
    );

    expect(chatService.handleOutgoingEchoMessage).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      agentId: 'agent-1',
      toPhone: '5492235551111',
      customerName: 'Juan Pérez',
      text: 'Hola Juan, te escribo desde el celular',
      whatsappMessageId: 'wamid.echo.1',
    });
    expect(chatService.handleIncomingCustomerMessage).not.toHaveBeenCalled();
  });

  it('debe ignorar ecos unsupported sin crear mensajes ni fallar', async () => {
    const { controller, chatService, res } = buildController();

    await controller.handleWebhookEvent(
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'smb_message_echoes',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: 'phone-id-1' },
                  message_echoes: [
                    {
                      from: '5492234000000',
                      to: '5492235551111',
                      id: 'wamid.echo.edit',
                      type: 'unsupported',
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      res,
    );

    expect(chatService.handleOutgoingEchoMessage).not.toHaveBeenCalled();
  });
});
