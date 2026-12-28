import {
  BadGatewayException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import {
  ERP_API_KEY_HEADER,
  ERP_SERVICE_ORDERS_ENDPOINT,
  readErpOrdersConnection,
} from '../erp-connection.config';
import { joinErpUrl } from '../erp-mapper.helper';

/** Lo que recibe el ERP para crear la orden (ver CreateWhatsappServiceOrderDto en el ERP). */
export interface ErpServiceOrderRequest {
  whatsappTicketId: string;
  ticketCode?: string;
  serviceType: 'ONSITE_PHYSICAL' | 'REMOTE_WHATSAPP';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  codClient?: string;
  machineId?: number;
  problemId?: number;
  clientName?: string;
  reportedEquipment?: string;
  contactName?: string;
  contactPhone?: string;
  title: string;
  description?: string;
  /** Observaciones editadas por el operador; si no viene, el ERP las arma con el reclamo. */
  note?: string;
  operatorName: string;
}

export interface ErpServiceOrderResponse {
  id: number;
  orderNumber: string | null;
  status: string;
  category: string;
  /** false: el ticket ya tenía orden en el ERP y se devolvió esa. */
  created: boolean;
}

/** Si el ERP tarda más, se corta; reintentar es seguro porque el ERP no duplica la orden del ticket. */
export const ERP_ORDER_TIMEOUT_MS = 20000;

const erpMessage = (data: unknown): string => {
  const message = (data as { message?: unknown } | undefined)?.message;
  if (Array.isArray(message)) return message.join(', ');
  return typeof message === 'string' ? message : '';
};

/**
 * Traduce la falla del ERP a un mensaje que el operador pueda entender.
 * Nunca incluye la clave ni la URL completa.
 */
export const toErpOrderError = (error: unknown): Error => {
  if (!isAxiosError(error)) {
    return new BadGatewayException('No se pudo crear la orden en el ERP.');
  }
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return new GatewayTimeoutException(
      'El ERP no respondió a tiempo. Volvé a intentar: si la orden ya se creó, se usa la misma.',
    );
  }

  const status = error.response?.status;
  const detail = erpMessage(error.response?.data);
  if (!status) {
    return new BadGatewayException('No se pudo conectar con el ERP.');
  }
  if (status === 401 || status === 403) {
    return new BadGatewayException(
      'El ERP rechazó la clave de órdenes (revisar ERP_ORDERS_API_KEY y WHATSAPP_AI_ORDERS_KEY).',
    );
  }
  if (status === 404) {
    return new BadGatewayException(
      'El ERP todavía no tiene habilitada la creación de órdenes desde WhatsApp IA.',
    );
  }
  if (status === 503) {
    return new BadGatewayException(
      detail || 'La creación de órdenes no está habilitada en el ERP.',
    );
  }
  if (status === 400 || status === 422) {
    return new BadGatewayException(
      `El ERP rechazó los datos de la orden${detail ? `: ${detail}` : '.'}`,
    );
  }
  return new BadGatewayException(`El ERP respondió con un error (${status}).`);
};

/**
 * Crea órdenes de servicio en HelpCopies ERP. Es la única escritura de WhatsApp IA en el ERP:
 * solo la dispara un operador con permiso, desde el ticket.
 */
@Injectable()
export class ErpServiceOrderClient {
  private readonly logger = new Logger(ErpServiceOrderClient.name);

  constructor(private readonly httpService: HttpService) {}

  async createOrder(
    request: ErpServiceOrderRequest,
  ): Promise<ErpServiceOrderResponse> {
    const connection = readErpOrdersConnection();
    if (!connection.baseUrl || !connection.apiKey) {
      throw new ServiceUnavailableException(
        `Falta configurar ${connection.missing.join(' y ')} en el servidor de WhatsApp IA.`,
      );
    }

    const url = joinErpUrl(connection.baseUrl, ERP_SERVICE_ORDERS_ENDPOINT);
    try {
      const response = await firstValueFrom(
        this.httpService.post<ErpServiceOrderResponse>(url, request, {
          timeout: ERP_ORDER_TIMEOUT_MS,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            [ERP_API_KEY_HEADER]: connection.apiKey,
          },
        }),
      );
      return response.data;
    } catch (error) {
      const mapped = toErpOrderError(error);
      this.logger.warn(
        `[HelpCopies ERP] No se pudo crear la orden del ticket ${request.whatsappTicketId}: ${mapped.message}`,
      );
      throw mapped;
    }
  }
}
