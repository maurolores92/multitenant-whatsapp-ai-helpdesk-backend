import {
  BadGatewayException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import {
  ErpServiceOrderClient,
  ErpServiceOrderRequest,
  ERP_ORDER_TIMEOUT_MS,
  toErpOrderError,
} from './erp-service-order.client';

const request: ErpServiceOrderRequest = {
  whatsappTicketId: 'ticket-1',
  serviceType: 'ONSITE_PHYSICAL',
  priority: 'MEDIUM',
  title: 'No imprime',
  operatorName: 'Juan',
};

const axiosError = (status?: number, data?: unknown, code?: string) =>
  new AxiosError(
    'falla',
    code,
    undefined,
    undefined,
    status
      ? {
          status,
          data,
          statusText: '',
          headers: {},
          config: { headers: new AxiosHeaders() },
        }
      : undefined,
  );

describe('ErpServiceOrderClient', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('envía la orden al ERP con la clave de órdenes (no la de sincronización)', async () => {
    process.env.ERP_BASE_URL = 'https://erp.test/api/';
    process.env.ERP_ORDERS_API_KEY = 'clave-ordenes';
    process.env.ERP_SYNC_API_KEY = 'clave-lectura';
    const post = jest.fn().mockReturnValue(
      of({
        data: {
          id: 10,
          orderNumber: '4521',
          status: 'CREATED',
          category: 'STANDARD',
          created: true,
        },
      }),
    );
    const client = new ErpServiceOrderClient({
      post,
    } as unknown as HttpService);

    const result = await client.createOrder(request);

    expect(result.orderNumber).toBe('4521');
    expect(post).toHaveBeenCalledWith(
      'https://erp.test/api/integrations/whatsapp/service-orders',
      request,
      expect.objectContaining({
        timeout: ERP_ORDER_TIMEOUT_MS,
        headers: expect.objectContaining({
          'x-api-key': 'clave-ordenes',
        }) as unknown,
      }),
    );
  });

  it('sin ERP_ORDERS_API_KEY no llama al ERP', async () => {
    process.env.ERP_BASE_URL = 'https://erp.test/api';
    delete process.env.ERP_ORDERS_API_KEY;
    const post = jest.fn();
    const client = new ErpServiceOrderClient({
      post,
    } as unknown as HttpService);

    await expect(client.createOrder(request)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('traduce la falla del ERP a un error entendible', async () => {
    process.env.ERP_BASE_URL = 'https://erp.test/api';
    process.env.ERP_ORDERS_API_KEY = 'clave-ordenes';
    const post = jest
      .fn()
      .mockReturnValue(
        throwError(() =>
          axiosError(401, { message: 'Clave de integración inválida' }),
        ),
      );
    const client = new ErpServiceOrderClient({
      post,
    } as unknown as HttpService);

    await expect(client.createOrder(request)).rejects.toThrow(
      /ERP_ORDERS_API_KEY/,
    );
  });

  it('mapea cada tipo de error', () => {
    expect(
      toErpOrderError(axiosError(undefined, undefined, 'ECONNABORTED')),
    ).toBeInstanceOf(GatewayTimeoutException);
    expect(toErpOrderError(axiosError())).toBeInstanceOf(BadGatewayException);
    expect(toErpOrderError(axiosError(404)).message).toMatch(
      /todavía no tiene habilitada/,
    );
    expect(
      toErpOrderError(
        axiosError(503, { message: 'falta WHATSAPP_AI_ORDERS_KEY' }),
      ).message,
    ).toBe('falta WHATSAPP_AI_ORDERS_KEY');
    expect(
      toErpOrderError(
        axiosError(400, { message: ['machineId must be an integer'] }),
      ).message,
    ).toBe(
      'El ERP rechazó los datos de la orden: machineId must be an integer',
    );
    expect(toErpOrderError(axiosError(500)).message).toBe(
      'El ERP respondió con un error (500).',
    );
    expect(toErpOrderError(new Error('x'))).toBeInstanceOf(BadGatewayException);
  });
});
