import { SenderType } from '@prisma/client';
import { buildSimulatedMessages } from './simulated-conversation';

describe('buildSimulatedMessages', () => {
  const hoursAgo = (hours: number) =>
    new Date(Date.now() - hours * 3_600_000).toISOString();

  it('debe armar el chat como lo guarda WhatsApp, con el mensaje actual al final', () => {
    const result = buildSimulatedMessages(
      {
        message: 'es esta',
        imageBase64: 'QUJD',
        imageMimeType: 'image/png',
        history: [
          { sender: 'user', text: 'muy viejo', timestamp: hoursAgo(30) },
          { sender: 'user', text: 'no imprime', timestamp: hoursAgo(1) },
          {
            sender: 'bot',
            text: '¿Cuál equipo?\n\n[Simulación de Ticket IA]: {"a":1}',
          },
        ],
      },
      24,
    );

    expect(
      result.map(({ senderType, content }) => [senderType, content]),
    ).toEqual([
      [SenderType.CUSTOMER, 'no imprime'],
      [SenderType.BOT, '¿Cuál equipo?'],
      [SenderType.CUSTOMER, 'es esta'],
    ]);
    expect(result[2].mediaUrl).toBe('data:image/png;base64,QUJD');
  });

  it('debe leer solo el mensaje actual en los módulos sin memoria', () => {
    const result = buildSimulatedMessages(
      { message: 'hola', history: [{ sender: 'user', text: 'antes' }] },
      null,
    );

    expect(result.map(({ content }) => content)).toEqual(['hola']);
  });
});
