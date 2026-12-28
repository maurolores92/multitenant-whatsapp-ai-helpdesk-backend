const ESCALATION_MARKER = /ESCALATION_JSON\s*:?/;
const FENCE_BEFORE_MARKER = /(?:```[a-z]*|`)\s*$/i;

export interface EscalationOutput {
  replyText: string;
  escalationPayload: Record<string, any> | null;
  /** La IA quiso crear o actualizar un ticket, pero el JSON llegó cortado, inválido o contradictorio. */
  isMalformed: boolean;
}

/** Posición de la llave que cierra el primer objeto JSON del texto (-1 si está cortado). */
const findObjectEnd = (text: string, start: number): number => {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i;
  }
  return -1;
};

const parseObject = (json: string): Record<string, any> | null => {
  try {
    return JSON.parse(json) as Record<string, any>;
  } catch {
    return null;
  }
};

/** Pide un ticket nuevo sin derivar: el protocolo lo prohíbe y no se sabe qué quiso hacer la IA. */
const isContradictory = (payload: Record<string, any>) =>
  payload.ticketAction === 'CREATE' && !payload.shouldEscalate;

/** Texto para el cliente que haya quedado después del JSON (sin marcas de bloque de código). */
const cleanTrailingText = (text: string) =>
  text.split(ESCALATION_MARKER)[0].replace(/`+/g, '').trim();

/**
 * Separa la respuesta para el cliente del pedido de ticket. Acepta texto o marcas de código alrededor del
 * JSON y nunca devuelve el JSON como parte de la respuesta.
 */
export const parseEscalationOutput = (rawText: string): EscalationOutput => {
  const marker = ESCALATION_MARKER.exec(rawText);
  if (!marker) {
    return {
      replyText: rawText.trim(),
      escalationPayload: null,
      isMalformed: false,
    };
  }

  const before = rawText
    .slice(0, marker.index)
    .replace(FENCE_BEFORE_MARKER, '')
    .trim();
  const after = rawText.slice(marker.index + marker[0].length);
  const start = after.indexOf('{');
  const end = start === -1 ? -1 : findObjectEnd(after, start);
  const payload = end === -1 ? null : parseObject(after.slice(start, end + 1));

  if (!payload || isContradictory(payload)) {
    return { replyText: before, escalationPayload: null, isMalformed: true };
  }

  return {
    replyText: [before, cleanTrailingText(after.slice(end + 1))]
      .filter(Boolean)
      .join('\n'),
    escalationPayload: payload,
    isMalformed: false,
  };
};
