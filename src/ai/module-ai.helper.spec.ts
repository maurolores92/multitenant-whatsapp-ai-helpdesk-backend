import { SenderType } from '@prisma/client';
import {
  buildModuleConversationContext,
  parseHandoffOutput,
} from './module-ai.helper';

describe('module-ai.helper', () => {
  describe('parseHandoffOutput', () => {
    it('debe devolver la respuesta sin derivación cuando la IA resuelve la consulta', () => {
      const raw = 'El vencimiento es el día 15.';

      const result = parseHandoffOutput(raw);

      expect(result).toEqual({
        replyText: 'El vencimiento es el día 15.',
        handoffReason: null,
      });
    });

    it('debe separar el motivo de derivación del texto para el cliente', () => {
      const raw =
        'Te derivo con una persona del equipo.\nHANDOFF_JSON:{"reason":"Consulta de facturación"}';

      const result = parseHandoffOutput(raw);

      expect(result).toEqual({
        replyText: 'Te derivo con una persona del equipo.',
        handoffReason: 'Consulta de facturación',
      });
    });

    it('debe derivar igual si el JSON de derivación viene mal formado', () => {
      const raw = 'Te derivo.\nHANDOFF_JSON:{reason:';

      const result = parseHandoffOutput(raw);

      expect(result.replyText).toBe('Te derivo.');
      expect(result.handoffReason).toBe('Derivación solicitada por la IA');
    });
  });

  describe('buildModuleConversationContext', () => {
    it('no debe pedir ni mencionar equipos', () => {
      const context = buildModuleConversationContext({
        contactName: 'Juan',
        recentMessages: [{ senderType: SenderType.CUSTOMER, content: 'Hola' }],
        latestMessage: 'Consulta',
      });

      expect(context).toContain('CONTACTO EN CHAT: Juan');
      expect(context).not.toMatch(/equipo/i);
    });
  });
});
