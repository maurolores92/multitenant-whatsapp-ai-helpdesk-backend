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
import { MAX_INSISTENCES } from '../outreach-messages';

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_SEND_DAYS = 10;
/** Hasta un horario por hora del día */
export const MAX_SEND_TIMES = 24;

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

  /** 1 a 31; en los meses más cortos la campaña se adelanta para terminar el último día */
  @IsInt()
  @Min(1)
  @Max(31)
  firstSendDay: number;

  /** Días de la campaña; los mensajes avanzan de a uno por horario de envío */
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
