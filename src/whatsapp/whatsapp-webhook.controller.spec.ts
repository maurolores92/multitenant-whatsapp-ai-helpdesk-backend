import { AgentArea } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { PrismaService } from '../prisma/prisma.service';
import { ChatService } from '../chat/chat.service';
import { MetaCloudApiService } from './providers/meta-cloud-api.service';
import { MessageDeliveryStatusService } from '../chat/services/message-delivery-status.service';

describe('WhatsAppWebhookController (Coexistencia)', () => {
  const buildController = () => {
    const prisma = {
      whatsAppAgent: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'agent-1',
          name: 'Servicio Técnico',
          area: AgentArea.TECHNICAL_SERVICE,
          isActive: true,
          tenant: { id: 'tenant-1', isActive: true },
        }),
      },
      tenant: { findUnique: jest.fn(), findFirst: jest.fn() },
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
      get: jest.fn().mockReturnValue('meta_webhook_verify_token_whatsapp_crm'),
    };

    const controller = new WhatsAppWebhookController(
      configService as unknown as ConfigService,
      prisma as unknown as PrismaService,
      chatService as unknown as ChatService,
      metaCloudApiService as unknown as MetaCloudApiService,
      deliveryStatus as unknown as MessageDeliveryStatusService,
    );

    const res = {
      status: jest.fn().mockReturnThis(),
      send: jest.fn(),
    } as unknown as Response;

    return { controller, chatService, metaCloudApiService, res };
  };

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
                  contacts: [{ wa_id: '5492235551111', profile: { name: 'Juan Pérez' } }],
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
