import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  RawBodyRequest,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { isValidMetaSignature } from '../meta-webhook-security';

/**
 * Solo deja pasar avisos del webhook firmados por Meta con el App Secret de nuestra app.
 * Sin esto, cualquiera que conozca la URL podría inyectar mensajes falsos (crear chats, tickets y consumir IA).
 * Si META_APP_SECRET no está configurado se rechaza todo: no se aceptan avisos sin poder verificarlos.
 */
@Injectable()
export class MetaWebhookSignatureGuard implements CanActivate {
  private readonly logger = new Logger(MetaWebhookSignatureGuard.name);

  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<RawBodyRequest<Request>>();
    const appSecret = this.configService
      .get<string>('META_APP_SECRET', '')
      .trim();

    if (!appSecret) {
      this.logger.error(
        'META_APP_SECRET no está configurado: se rechazan los avisos del webhook de Meta.',
      );
      throw new UnauthorizedException('Webhook sin verificación configurada');
    }

    if (
      !isValidMetaSignature(
        request.rawBody,
        request.header('x-hub-signature-256'),
        appSecret,
      )
    ) {
      this.logger.warn(
        `Aviso de webhook con firma ausente o inválida rechazado (IP ${request.ip}).`,
      );
      throw new UnauthorizedException('Firma de webhook inválida');
    }

    return true;
  }
}
