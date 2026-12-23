import { MetaMessageTemplate } from '../whatsapp/providers/meta-cloud-api.service';
import {
  toOutreachTemplateOption,
  toOutreachTemplateOptions,
} from './meta-template.mapper';

const template = (
  overrides: Partial<MetaMessageTemplate> = {},
): MetaMessageTemplate => ({
  name: 'contadores_recordatorio',
  language: 'es_AR',
  status: 'APPROVED',
  category: 'UTILITY',
  components: [
    { type: 'BODY', text: 'Hola {{1}}, ¿nos enviás los contadores?' },
  ],
  ...overrides,
});

describe('toOutreachTemplateOption', () => {
  it('debe ofrecer una plantilla aprobada con {{1}} como nombre del cliente', () => {
    const result = toOutreachTemplateOption(template());

    expect(result).toEqual({
      name: 'contadores_recordatorio',
      languageCode: 'es_AR',
      category: 'UTILITY',
      body: 'Hola {{1}}, ¿nos enviás los contadores?',
      usesClientName: true,
      supported: true,
      unsupportedReason: null,
    });
  });

  it('debe aceptar una plantilla sin variables ni botones variables', () => {
    const result = toOutreachTemplateOption(
      template({
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Lectura mensual' },
          { type: 'BODY', text: 'Recordá enviar los contadores.' },
          {
            type: 'BUTTONS',
            buttons: [
              { type: 'QUICK_REPLY', text: 'BAJA' },
              { type: 'URL', text: 'Web', url: 'https://example.com' },
            ],
          },
        ],
      }),
    );

    expect(result?.supported).toBe(true);
    expect(result?.usesClientName).toBe(false);
  });

  it('no debe ofrecer plantillas que no están aprobadas', () => {
    const result = toOutreachTemplateOption(template({ status: 'PENDING' }));

    expect(result).toBeNull();
  });

  it.each([
    [
      'encabezado con imagen',
      [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'Hola' },
      ],
      'imagen',
    ],
    [
      'encabezado con variable',
      [
        { type: 'HEADER', format: 'TEXT', text: 'Hola {{1}}' },
        { type: 'BODY', text: 'Hola' },
      ],
      'encabezado',
    ],
    [
      'más de una variable',
      [{ type: 'BODY', text: 'Hola {{1}}, vence el {{2}}' }],
      'más variables',
    ],
    [
      'botón con URL variable',
      [
        { type: 'BODY', text: 'Hola' },
        {
          type: 'BUTTONS',
          buttons: [{ type: 'URL', url: 'https://x.com/{{1}}' }],
        },
      ],
      'URL variable',
    ],
    [
      'carrusel',
      [{ type: 'BODY', text: 'Mirá nuestros productos' }, { type: 'CAROUSEL' }],
      'carrusel',
    ],
    [
      'botón de código',
      [
        { type: 'BODY', text: 'Hola' },
        { type: 'BUTTONS', buttons: [{ type: 'COPY_CODE' }] },
      ],
      'botones',
    ],
  ])('debe marcar como no utilizable: %s', (_case, components, reason) => {
    const result = toOutreachTemplateOption(template({ components }));

    expect(result?.supported).toBe(false);
    expect(result?.unsupportedReason).toContain(reason);
  });

  it('debe rechazar variables con nombre aunque sea una sola', () => {
    const result = toOutreachTemplateOption(
      template({
        parameter_format: 'NAMED',
        components: [{ type: 'BODY', text: 'Hola {{nombre}}' }],
      }),
    );

    expect(result?.supported).toBe(false);
    expect(result?.unsupportedReason).toContain('con nombre');
  });
});

describe('toOutreachTemplateOptions', () => {
  it('debe filtrar las no aprobadas y ordenar por nombre e idioma', () => {
    const result = toOutreachTemplateOptions([
      template({ name: 'b_aviso' }),
      template({ name: 'a_aviso', language: 'es' }),
      template({ name: 'a_aviso', language: 'en_US' }),
      template({ name: 'c_rechazada', status: 'REJECTED' }),
    ]);

    expect(result.map((t) => `${t.name}/${t.languageCode}`)).toEqual([
      'a_aviso/en_US',
      'a_aviso/es',
      'b_aviso/es_AR',
    ]);
  });
});
