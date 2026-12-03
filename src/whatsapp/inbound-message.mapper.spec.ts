import { AgentArea } from '@prisma/client';
import { mapInboundMessage } from './inbound-message.mapper';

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

  it('no debe procesar documentos ni audios en Soporte Técnico', () => {
    const document = { type: 'document', document: { id: 'doc-1' } };
    const audio = { type: 'audio', audio: { id: 'aud-1' } };

    const result = [document, audio].map((msg) =>
      mapInboundMessage(msg, AgentArea.TECHNICAL_SERVICE),
    );

    expect(result).toEqual([null, null]);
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
});
