import { BadRequestException, Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import {
  ERP_API_KEY_HEADER,
  ERP_SYNC_ENDPOINTS,
  readErpConnection,
} from '../erp-connection.config';
import { joinErpUrl } from '../erp-mapper.helper';

/** Empresa (base de Tango) de la que se piden los estados de cuenta. */
export type ErpStatementsCompany = 'HC' | 'BK';

/** Renglón de un comprobante, tal como lo envía el ERP. */
export interface ErpStatementItem {
  codigoArticulo?: string;
  descripcion?: string;
  cantidad?: number;
  precioUnitario?: number;
  porcentajeDescuento?: number;
  importeNeto?: number;
}

/** Comprobante pendiente, tal como lo envía el ERP. */
export interface ErpStatementInvoice {
  tipoComprobante?: string;
  numeroComprobante?: string;
  fechaEmision?: string | null;
  fechaVencimiento?: string | null;
  importeTotal?: number;
  importeCancelado?: number;
  saldoPendiente?: number;
  estado?: string;
  items?: ErpStatementItem[];
}

/** Estado de cuenta de un cliente con deuda, tal como lo envía el ERP. */
export interface ErpStatementClient {
  codigoCliente?: string;
  razonSocial?: string;
  nombreFantasia?: string;
  cuit?: string;
  telefono?: string;
  email?: string;
  domicilio?: string;
  localidad?: string;
  codigoPostal?: string;
  saldoCC?: number;
  totalPendiente?: number;
  facturas?: ErpStatementInvoice[];
}

export interface ErpStatementsPage {
  data: ErpStatementClient[];
  total: number;
}

/** Clientes por página: el ERP acepta hasta 200; 100 mantiene cada consulta a Tango corta. */
export const STATEMENTS_PAGE_SIZE = 100;
/** Tope de páginas por empresa (protege de un bucle si el ERP informara mal el total). */
export const STATEMENTS_MAX_PAGES = 200;
const STATEMENTS_TIMEOUT_MS = 60000;

/**
 * Descarga los estados de cuenta de una empresa del ERP, página por página, con la clave de
 * sincronización (solo lectura). Si una página falla se lanza el error: quien sincroniza conserva
 * los datos anteriores en lugar de quedarse con una lista incompleta.
 */
@Injectable()
export class ErpAccountStatementsClient {
  constructor(private readonly httpService: HttpService) {}

  async fetchAll(company: ErpStatementsCompany): Promise<ErpStatementClient[]> {
    const connection = readErpConnection();
    if (!connection.baseUrl || !connection.apiKey) {
      throw new BadRequestException(
        `Falta configurar ${connection.missing.join(' y ')} en las variables de entorno del servidor de WhatsApp IA`,
      );
    }
    const url = joinErpUrl(
      connection.baseUrl,
      ERP_SYNC_ENDPOINTS.accountStatements,
    );
    const headers = {
      Accept: 'application/json',
      [ERP_API_KEY_HEADER]: connection.apiKey,
    };

    const clients: ErpStatementClient[] = [];
    for (let page = 0; page < STATEMENTS_MAX_PAGES; page++) {
      const { data } = await firstValueFrom(
        this.httpService.get<ErpStatementsPage>(url, {
          headers,
          params: { company, page, pageSize: STATEMENTS_PAGE_SIZE },
          timeout: STATEMENTS_TIMEOUT_MS,
        }),
      );
      const rows = Array.isArray(data?.data) ? data.data : [];
      clients.push(...rows);
      const total = Number(data?.total) || 0;
      if (rows.length < STATEMENTS_PAGE_SIZE || clients.length >= total) {
        break;
      }
    }
    return clients;
  }
}
