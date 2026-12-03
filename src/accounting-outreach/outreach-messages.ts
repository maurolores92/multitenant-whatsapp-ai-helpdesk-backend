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
  /** Se envía como texto libre: el cliente acaba de responder (ventana de 24 h abierta) */
  final: { body: string };
}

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
      ? raw.insistences.map(toTemplate)
      : [],
    final: { body: typeof finalRaw.body === 'string' ? finalRaw.body : '' },
  };
};

/**
 * Plantilla de insistencia por nivel (1 = insistencia nivel 1, que se envía el 2.º día de campaña).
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
