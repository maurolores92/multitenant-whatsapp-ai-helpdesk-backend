import { SenderType } from '@prisma/client';
import {
  buildConversationBlocks,
  splitUnansweredMessages,
  unansweredText,
} from './unanswered-messages.context';

const customer = (content: string) => ({
  senderType: SenderType.CUSTOMER,
  content,
});
const bot = (content: string) => ({ senderType: SenderType.BOT, content });

const TONER =
  'SOY NICOLAS, DE PAPELERA CAMOGA. PODRIAN PASAR A REPONER EL TONER DE LA IMPRESORA ID 2195';

describe('mensajes del cliente sin responder', () => {
  it('toma como pendientes los mensajes del cliente posteriores a la última respuesta', () => {
    const messages = [
      customer('hola'),
      bot('¿En qué te ayudo?'),
      customer(TONER),
      customer('MUCHAS GRACIAS'),
    ];

    const { history, unanswered } = splitUnansweredMessages(messages);

    expect(unanswered.map((m) => m.content)).toEqual([TONER, 'MUCHAS GRACIAS']);
    expect(history.map((m) => m.content)).toEqual([
      'hola',
      '¿En qué te ayudo?',
    ]);
  });

  it('un pedido seguido de un "gracias" se muestran juntos para responder, no el pedido como historial', () => {
    const blocks = buildConversationBlocks(
      [customer(TONER), customer('MUCHAS GRACIAS')],
      'MUCHAS GRACIAS',
    ).join('\n\n');

    expect(blocks).toContain('MENSAJES DEL CLIENTE SIN RESPONDER');
    expect(blocks).toContain(`1. "${TONER}"`);
    expect(blocks).toContain('2. "MUCHAS GRACIAS"');
    expect(blocks).not.toContain('HISTORIAL RECIENTE');
    expect(blocks).not.toContain('ÚLTIMO MENSAJE DEL CLIENTE');
  });

  it('con un solo mensaje pendiente mantiene el formato de siempre', () => {
    const blocks = buildConversationBlocks(
      [customer('hola'), bot('¿En qué te ayudo?'), customer('no imprime')],
      'no imprime',
    ).join('\n\n');

    expect(blocks).toContain(
      'HISTORIAL RECIENTE DE LA CONVERSACIÓN:\nCliente: hola',
    );
    expect(blocks).toContain('ÚLTIMO MENSAJE DEL CLIENTE:\n"no imprime"');
    expect(blocks).not.toContain('SIN RESPONDER');
  });

  it('una respuesta de un operador también cuenta como respondido', () => {
    const { unanswered } = splitUnansweredMessages([
      customer('no imprime'),
      { senderType: SenderType.AGENT, content: 'Ya lo vemos' },
      customer('gracias'),
    ]);

    expect(unanswered.map((m) => m.content)).toEqual(['gracias']);
  });

  it('el texto a responder junta todos los pendientes', () => {
    expect(
      unansweredText(
        [customer(TONER), customer('MUCHAS GRACIAS')],
        'MUCHAS GRACIAS',
      ),
    ).toBe(`${TONER}\nMUCHAS GRACIAS`);
    expect(unansweredText([customer('hola')], 'hola')).toBe('hola');
  });

  it('al evaluar todo el chat no hay "último mensaje": el pedido no queda tapado por el agradecimiento', () => {
    const blocks = buildConversationBlocks(
      [
        customer(TONER),
        customer('MUCHAS GRACIAS'),
        bot('Gracias a vos, saludos.'),
      ],
      'MUCHAS GRACIAS',
      { wholeChat: true },
    ).join('\n\n');

    expect(blocks).toContain('CONVERSACIÓN A EVALUAR');
    expect(blocks).toContain(`Cliente: ${TONER}`);
    expect(blocks).toContain('Asistente IA: Gracias a vos, saludos.');
    expect(blocks).not.toContain('ÚLTIMO MENSAJE DEL CLIENTE');
  });
});
