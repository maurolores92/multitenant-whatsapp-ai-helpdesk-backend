import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  OutreachFinalMessageDto,
  OutreachTemplateMessageDto,
} from './outreach-message.dto';

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_SEND_DAYS = 10;
export const MAX_SEND_TIMES = 4;
/** Un nivel de insistencia por cada día de campaña después del primero */
export const MAX_INSISTENCES = MAX_SEND_DAYS - 1;

export class OutreachMessagesDto {
  @ValidateNested()
  @Type(() => OutreachTemplateMessageDto)
  initial: OutreachTemplateMessageDto;

  @IsArray()
  @ArrayMaxSize(MAX_INSISTENCES)
  @ValidateNested({ each: true })
  @Type(() => OutreachTemplateMessageDto)
  insistences: OutreachTemplateMessageDto[];

  @ValidateNested()
  @Type(() => OutreachFinalMessageDto)
  final: OutreachFinalMessageDto;
}

export class UpdateOutreachConfigDto {
  @IsBoolean()
  isEnabled: boolean;

  /** Hasta el 28 para que exista en todos los meses */
  @IsInt()
  @Min(1)
  @Max(28)
  firstSendDay: number;

  /** Día 1 = mensaje inicial; cada día siguiente, un nivel de insistencia */
  @IsInt()
  @Min(1)
  @Max(MAX_SEND_DAYS)
  sendDays: number;

  @IsArray()
  @ArrayMinSize(1, { message: 'Configurá al menos un horario de envío' })
  @ArrayMaxSize(MAX_SEND_TIMES)
  @Matches(TIME_OF_DAY, {
    each: true,
    message: 'Cada horario de envío debe tener formato HH:mm',
  })
  sendTimes: string[];

  @ValidateNested()
  @Type(() => OutreachMessagesDto)
  messages: OutreachMessagesDto;
}
