/** Mensaje que se envía como plantilla aprobada por Meta (el sistema inicia la conversación). */
export interface OutreachTemplateMessage {
  /** Nombre de la plantilla en Meta (WhatsApp Manager) */
  templateName: string;
  /** Idioma de la plantilla en Meta (ej. es_AR) */
  languageCode: string;
  /** Texto de referencia; si incluye {{1}} se reemplaza por el nombre del cliente */
  body: string;
}

export interface OutreachMessages {
  initial: OutreachTemplateMessage;
  insistences: OutreachTemplateMessage[];
  /**
   * Confirmación del contador: texto libre que se envía cuando el cliente manda el contador
   * (ventana de 24 h abierta). {{contador}} = número recibido. Se guarda como `final` por compatibilidad.
   */
  final: { body: string };
}

/**
 * Plantillas que se configuran: la inicial y hasta 2 insistencias. Los envíos no tienen tope: sale un
 * mensaje por cada horario de la campaña y, desde el 4.º, se repite la última insistencia.
 */
export const MAX_TEMPLATE_MESSAGES = 3;
export const MAX_INSISTENCES = MAX_TEMPLATE_MESSAGES - 1;
/** Texto sugerido de la confirmación del contador cuando todavía no se configuró. */
export const DEFAULT_AUTO_REPLY =
  '¡Gracias! Registramos el contador {{contador}}.';

const DEFAULT_LANGUAGE = 'es_AR';

const toTemplate = (value: unknown): OutreachTemplateMessage => {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<
    string,
    unknown
  >;
  return {
    templateName: typeof raw.templateName === 'string' ? raw.templateName : '',
    languageCode:
      typeof raw.languageCode === 'string' && raw.languageCode
        ? raw.languageCode
        : DEFAULT_LANGUAGE,
    body: typeof raw.body === 'string' ? raw.body : '',
  };
};

/** Lee el JSON guardado tolerando datos incompletos o de versiones anteriores. */
export const parseOutreachMessages = (value: unknown): OutreachMessages => {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<
    string,
    unknown
  >;
  const finalRaw = (
    raw.final && typeof raw.final === 'object' ? raw.final : {}
  ) as Record<string, unknown>;
  return {
    initial: toTemplate(raw.initial),
    insistences: Array.isArray(raw.insistences)
      ? raw.insistences.slice(0, MAX_INSISTENCES).map(toTemplate)
      : [],
    final: {
      body:
        typeof finalRaw.body === 'string' ? finalRaw.body : DEFAULT_AUTO_REPLY,
    },
  };
};

/**
 * Plantilla de insistencia por nivel (1 = insistencia nivel 1, que se envía en el 2.º horario de campaña).
 * Si hay menos plantillas que niveles, se repite la última.
 */
export const pickInsistenceMessage = (
  messages: OutreachMessages,
  insistenceNumber: number,
): OutreachTemplateMessage | null => {
  if (messages.insistences.length === 0) return null;
  const index = Math.min(insistenceNumber - 1, messages.insistences.length - 1);
  return messages.insistences[Math.max(index, 0)];
};
