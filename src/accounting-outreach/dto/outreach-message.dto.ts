import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** Mensaje enviado como plantilla aprobada por Meta. */
export class OutreachTemplateMessageDto {
  /** Nombre exacto de la plantilla en Meta: minúsculas, números y guion bajo. Vacío si aún no se cargó. */
  @IsString()
  @Matches(/^[a-z0-9_]*$/, {
    message:
      'El nombre de plantilla solo admite minúsculas, números y guion bajo',
  })
  @MaxLength(512)
  templateName: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2}(_[A-Z]{2})?$/, {
    message: 'Idioma inválido (ej. es_AR, es)',
  })
  languageCode?: string;

  @IsString()
  @MaxLength(1024)
  body: string;
}

/** Respuesta automática: texto libre (el cliente acaba de responder). */
export class OutreachFinalMessageDto {
  @IsString()
  @MaxLength(1024)
  body: string;
}
