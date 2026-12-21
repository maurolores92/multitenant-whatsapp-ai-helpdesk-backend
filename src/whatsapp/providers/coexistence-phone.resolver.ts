import { BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export interface CoexistencePhone {
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
}

interface MetaPhoneNumber {
  id?: string;
  display_phone_number?: string;
  is_on_biz_app?: boolean;
}

interface ResolveParams {
  /** URL de Graph API con versión, ej. https://graph.facebook.com/v27.0 */
  baseUrl: string;
  accessToken: string;
  wabaIds: string[];
  /** Número informado por la ventana de Meta; si falta, se revisan todos los de las cuentas. */
  phoneNumberId?: string;
  /** Números que ya usa otra línea: nunca son el que se está vinculando. */
  excludedPhoneNumberIds?: string[];
}

export const QR_NOT_COMPLETED_MESSAGE =
  'No se completó la vinculación por QR: Meta no informa ningún número disponible conectado a la app WhatsApp Business del celular. No se modificó la configuración de la línea.';

/**
 * Devuelve el único número que Meta confirma activo en la app WhatsApp Business del celular
 * (`is_on_biz_app`). Autorizar el acceso a una cuenta no alcanza: puede tener solo números de prueba
 * o de otra línea. Ante la duda falla, para no reemplazar una línea que ya funciona.
 */
export const resolveCoexistencePhone = async (
  httpService: HttpService,
  params: ResolveParams,
): Promise<CoexistencePhone> => {
  const { baseUrl, accessToken, wabaIds, phoneNumberId } = params;
  const excluded = new Set(params.excludedPhoneNumberIds ?? []);

  const get = async <T>(path: string, fields: string): Promise<T> => {
    const response = await firstValueFrom(
      httpService.get<T>(`${baseUrl}/${path}`, {
        params: { fields },
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    return response.data;
  };

  const linked = new Map<string, CoexistencePhone>();
  try {
    for (const wabaId of wabaIds) {
      const phones = await get<{ data?: MetaPhoneNumber[] }>(
        `${wabaId}/phone_numbers`,
        'id,display_phone_number',
      );
      for (const { id } of phones.data ?? []) {
        if (!id || excluded.has(id)) continue;
        if (phoneNumberId && id !== phoneNumberId) continue;

        const phone = await get<MetaPhoneNumber>(
          id,
          'is_on_biz_app,platform_type,display_phone_number',
        );
        if (phone.is_on_biz_app !== true) continue;
        linked.set(id, {
          wabaId,
          phoneNumberId: id,
          displayPhoneNumber: phone.display_phone_number ?? null,
        });
      }
    }
  } catch (error) {
    const metaError = error as {
      message?: string;
      response?: { data?: { error?: { message?: string } } };
    };
    throw new BadRequestException(
      `No se pudo verificar en Meta el número vinculado, así que no se modificó la línea: ${metaError.response?.data?.error?.message || metaError.message}`,
    );
  }

  const [phone, ...others] = linked.values();
  if (!phone) throw new BadRequestException(QR_NOT_COMPLETED_MESSAGE);
  if (others.length > 0) {
    const numbers = [phone, ...others]
      .map((item) => item.displayPhoneNumber ?? item.phoneNumberId)
      .join(', ');
    throw new BadRequestException(
      `Meta informa varios números vinculados (${numbers}) y no indica cuál corresponde a esta línea. No se modificó la configuración: cargá los datos del número en la configuración manual.`,
    );
  }

  return phone;
};
