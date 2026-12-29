import { CollectionPaymentMethod, CollectionVisitStatus } from '@prisma/client';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'La hora debe tener el formato HH:mm';

/** Cambios de la encargada de cobranzas sobre una visita: reprogramar, asignar, registrar el resultado. */
export class UpdateCollectionVisitDto {
  @IsEnum(CollectionVisitStatus, { message: 'Estado de visita inválido' })
  @IsOptional()
  status?: CollectionVisitStatus;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha debe tener el formato AAAA-MM-DD',
  })
  @IsOptional()
  scheduledDate?: string;

  @Matches(TIME, { message: TIME_MESSAGE })
  @IsOptional()
  timeFrom?: string;

  @Matches(TIME, { message: TIME_MESSAGE })
  @IsOptional()
  timeTo?: string;

  @IsString()
  @MaxLength(300, { message: 'La dirección es demasiado larga' })
  @IsOptional()
  address?: string;

  @IsString()
  @MaxLength(120, { message: 'El nombre de contacto es demasiado largo' })
  @IsOptional()
  contactName?: string;

  @IsString()
  @MaxLength(40, { message: 'El teléfono es demasiado largo' })
  @IsOptional()
  contactPhone?: string;

  @IsEnum(CollectionPaymentMethod, { message: 'Forma de pago inválida' })
  @IsOptional()
  paymentMethod?: CollectionPaymentMethod;

  @IsNumber({}, { message: 'El monto debe ser un número' })
  @Min(0.01, { message: 'El monto debe ser mayor a cero' })
  @IsOptional()
  amount?: number;

  @IsString()
  @MaxLength(500, { message: 'Las observaciones son demasiado largas' })
  @IsOptional()
  notes?: string;

  @IsString()
  @MaxLength(120, { message: 'El nombre del cobrador es demasiado largo' })
  @IsOptional()
  collectorName?: string;

  @IsNumber({}, { message: 'El monto cobrado debe ser un número' })
  @Min(0, { message: 'El monto cobrado no puede ser negativo' })
  @IsOptional()
  collectedAmount?: number;

  @IsString()
  @MaxLength(500, { message: 'El resultado es demasiado largo' })
  @IsOptional()
  resultNotes?: string;
}
