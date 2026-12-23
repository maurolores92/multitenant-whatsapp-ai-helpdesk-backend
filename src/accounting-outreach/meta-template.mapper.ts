import { MetaMessageTemplate } from '../whatsapp/providers/meta-cloud-api.service';

/** Plantilla aprobada en Meta, lista para elegir en Envíos programados. */
export interface OutreachTemplateOption {
  name: string;
  languageCode: string;
  category: string;
  /** Texto del cuerpo tal como está aprobado en Meta */
  body: string;
  /** El cuerpo lleva {{1}}: al enviar se completa con el nombre del cliente */
  usesClientName: boolean;
  /** Se puede enviar tal cual: el sistema solo sabe completar {{1}} con el nombre del cliente */
  supported: boolean;
  /** Por qué no se puede usar, si supported es false */
  unsupportedReason: string | null;
}

/** Botones que no piden datos al enviar (la URL solo si es fija). */
const STATIC_BUTTON_TYPES = new Set(['QUICK_REPLY', 'PHONE_NUMBER', 'URL']);
const MEDIA_HEADER_FORMATS = new Set([
  'IMAGE',
  'VIDEO',
  'DOCUMENT',
  'LOCATION',
]);

/** Partes de plantilla que se envían sin datos extra; cualquier otra (carrusel, oferta, etc.) no se admite. */
const SIMPLE_COMPONENT_TYPES = new Set(['HEADER', 'BODY', 'FOOTER', 'BUTTONS']);

const hasVariable = (text?: string) => /\{\{[^}]+\}\}/.test(text ?? '');

/** Variables del texto sin repetir: "{{1}} y {{1}}" → ["1"]. */
const variablesOf = (text: string) => [
  ...new Set([...text.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((m) => m[1])),
];

/** Primer motivo por el que la plantilla no se puede enviar solo con el nombre del cliente, o null. */
const findUnsupportedReason = (template: MetaMessageTemplate, body: string) => {
  const components = template.components ?? [];
  const header = components.find((c) => c.type === 'HEADER');
  const buttons = components.find((c) => c.type === 'BUTTONS')?.buttons ?? [];
  const variables = variablesOf(body);

  if (components.some((c) => !SIMPLE_COMPONENT_TYPES.has(c.type)))
    return 'Es un carrusel u otro formato especial que pide datos al enviar';
  if (header && MEDIA_HEADER_FORMATS.has(header.format ?? ''))
    return 'El encabezado lleva imagen, video, documento o ubicación';
  if (header && hasVariable(header.text))
    return 'El encabezado tiene una variable';
  if (variables.length > 0 && template.parameter_format === 'NAMED')
    return 'Usa variables con nombre: creala con {{1}} para el nombre del cliente';
  if (variables.length > 1 || (variables.length === 1 && variables[0] !== '1'))
    return 'Tiene más variables que {{1}}: solo se completa el nombre del cliente';
  if (buttons.some((b) => !STATIC_BUTTON_TYPES.has(b.type)))
    return 'Tiene botones que piden datos al enviar';
  if (buttons.some((b) => b.type === 'URL' && hasVariable(b.url)))
    return 'Tiene un botón con URL variable';
  return null;
};

/** Convierte una plantilla de Meta en opción; las que no están aprobadas no se ofrecen (null). */
export const toOutreachTemplateOption = (
  template: MetaMessageTemplate,
): OutreachTemplateOption | null => {
  if (template.status !== 'APPROVED') return null;
  const body = template.components?.find((c) => c.type === 'BODY')?.text ?? '';
  const unsupportedReason = findUnsupportedReason(template, body);
  return {
    name: template.name,
    languageCode: template.language,
    category: template.category ?? '',
    body,
    usesClientName: variablesOf(body).includes('1'),
    supported: unsupportedReason === null,
    unsupportedReason,
  };
};

/** Plantillas aprobadas ordenadas por nombre e idioma. */
export const toOutreachTemplateOptions = (templates: MetaMessageTemplate[]) =>
  templates
    .map(toOutreachTemplateOption)
    .filter((option): option is OutreachTemplateOption => option !== null)
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        a.languageCode.localeCompare(b.languageCode),
    );
