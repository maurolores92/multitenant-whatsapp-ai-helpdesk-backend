import { AgentArea } from '@prisma/client';
import { mapEchoMessage, mapInboundMessage } from './inbound-message.mapper';

describe('mapInboundMessage', () => {
  it('debe mantener igual el texto y las fotos en Soporte Técnico', () => {
    const text = { type: 'text', text: { body: 'Hola' } };
    const image = { type: 'image', image: { id: 'img-1' } };

    const mappedText = mapInboundMessage(text, AgentArea.TECHNICAL_SERVICE);
    const mappedImage = mapInboundMessage(image, AgentArea.TECHNICAL_SERVICE);

    expect(mappedText).toEqual({ text: 'Hola' });
    expect(mappedImage).toEqual({
      text: '[Imagen enviada por el cliente]',
      media: { id: 'img-1', fallbackMimeType: 'image/jpeg' },
    });
  });

  it.each([
    [
      { type: 'document', document: { id: 'f-1', filename: 'error.pdf' } },
      '[Documento: error.pdf]',
      'application/pdf',
    ],
    [
      { type: 'audio', audio: { id: 'f-1' } },
      '[Audio enviado por el cliente]',
      'audio/ogg',
    ],
    [
      { type: 'video', video: { id: 'f-1' } },
      '[Video enviado por el cliente]',
      'video/mp4',
    ],
  ])(
    'debe registrar en Soporte Técnico el archivo recibido (%j)',
    (msg, text, fallbackMimeType) => {
      const result = mapInboundMessage(msg, AgentArea.TECHNICAL_SERVICE);

      expect(result).toEqual({ text, media: { id: 'f-1', fallbackMimeType } });
    },
  );

  it('debe registrar en Soporte Técnico ubicaciones, contactos y botones', () => {
    const messages = [
      {
        type: 'location',
        location: { name: 'Local', latitude: 1, longitude: 2 },
      },
      {
        type: 'contacts',
        contacts: [
          { name: { formatted_name: 'Ana' }, phones: [{ phone: '+549' }] },
        ],
      },
      { type: 'interactive', interactive: { button_reply: { title: 'Sí' } } },
    ];

    const result = messages.map(
      (msg) => mapInboundMessage(msg, AgentArea.TECHNICAL_SERVICE)?.text,
    );

    expect(result).toEqual([
      '[Ubicación enviada por el cliente] Local https://maps.google.com/?q=1,2',
      '[Contacto enviado por el cliente] Ana +549',
      'Sí',
    ]);
  });

  it('debe registrar stickers y mensajes no compartidos sin pedir respuesta', () => {
    const messages = [
      { type: 'sticker', sticker: { id: 'st-1' } },
      { type: 'unsupported' },
    ];

    const result = messages.map((msg) =>
      mapInboundMessage(msg, AgentArea.TECHNICAL_SERVICE),
    );

    expect(result.map((mapped) => mapped?.expectsReply)).toEqual([
      false,
      false,
    ]);
  });

  it('debe seguir ignorando audios y documentos en el módulo General', () => {
    const audio = { type: 'audio', audio: { id: 'aud-1' } };

    const result = mapInboundMessage(audio, AgentArea.GENERAL);

    expect(result).toBeNull();
  });

  it('debe registrar en Contadores el contador enviado como documento o audio', () => {
    const document = {
      type: 'document',
      document: {
        id: 'doc-1',
        filename: 'contador.pdf',
        mime_type: 'application/pdf',
      },
    };
    const audio = { type: 'audio', audio: { id: 'aud-1' } };

    const mappedDocument = mapInboundMessage(document, AgentArea.ACCOUNTING);
    const mappedAudio = mapInboundMessage(audio, AgentArea.ACCOUNTING);

    expect(mappedDocument).toEqual({
      text: '[Documento: contador.pdf]',
      media: { id: 'doc-1', fallbackMimeType: 'application/pdf' },
    });
    expect(mappedAudio).toEqual({
      text: '[Audio enviado por el cliente]',
      media: { id: 'aud-1', fallbackMimeType: 'audio/ogg' },
    });
  });

  it('debe ignorar reacciones y otros tipos sin contenido', () => {
    const reaction = { type: 'reaction' };

    const result = mapInboundMessage(reaction, AgentArea.ACCOUNTING);

    expect(result).toBeNull();
  });

  describe('mapEchoMessage (Coexistencia)', () => {
    it('debe mapear texto, imagen, audio y documento enviados desde WhatsApp Business', () => {
      expect(
        mapEchoMessage({ type: 'text', text: { body: 'Ya voy para allá' } }),
      ).toEqual({ text: 'Ya voy para allá' });

      expect(
        mapEchoMessage({ type: 'image', image: { id: 'img-echo' } }),
      ).toEqual({
        text: '[Imagen enviada desde WhatsApp Business]',
        media: { id: 'img-echo', fallbackMimeType: 'image/jpeg' },
      });

      expect(
        mapEchoMessage({
          type: 'document',
          document: { id: 'doc-echo', filename: 'presupuesto.pdf' },
        }),
      ).toEqual({
        text: '[Documento: presupuesto.pdf]',
        media: { id: 'doc-echo', fallbackMimeType: 'application/pdf' },
      });

      expect(
        mapEchoMessage({ type: 'audio', audio: { id: 'aud-echo' } }),
      ).toEqual({
        text: '[Audio enviado desde WhatsApp Business]',
        media: { id: 'aud-echo', fallbackMimeType: 'audio/ogg' },
      });
    });

    it('debe ignorar ecos unsupported (ej. ediciones de mensaje en la app móvil)', () => {
      expect(mapEchoMessage({ type: 'unsupported' })).toBeNull();
    });
  });
});
