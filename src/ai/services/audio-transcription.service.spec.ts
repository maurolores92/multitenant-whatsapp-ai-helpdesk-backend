import { GoogleGenAI } from '@google/genai';
import { SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AUDIO_PLACEHOLDER } from '../audio-message';
import { AudioTranscriptionService } from './audio-transcription.service';

describe('AudioTranscriptionService', () => {
  const audio = {
    id: 'msg-1',
    senderType: SenderType.CUSTOMER,
    content: AUDIO_PLACEHOLDER,
    mediaUrl: 'data:audio/ogg; codecs=opus;base64,QUJD',
  };
  const build = () => {
    const update = jest.fn();
    const generateContent = jest.fn();
    const gemini = {
      client: { models: { generateContent } } as unknown as GoogleGenAI,
      model: 'gemini-test',
    };
    const service = new AudioTranscriptionService({
      message: { update },
    } as unknown as PrismaService);
    return { update, generateContent, gemini, service };
  };

  it('debe guardar la transcripción para que la lean la IA y el operador', async () => {
    const { service, gemini, generateContent, update } = build();
    generateContent.mockResolvedValue({ text: ' No imprime el 4471 ' });

    const [result] = await service.transcribePending([audio], gemini);

    const content = '[Audio transcripto]: No imprime el 4471';
    expect(result.content).toBe(content);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { content },
    });
    expect(JSON.stringify(generateContent.mock.calls[0])).toContain(
      '"mimeType":"audio/ogg"',
    );
  });

  it('debe dejar el mensaje igual si no se entiende o Gemini falla', async () => {
    const { service, gemini, generateContent, update } = build();
    generateContent
      .mockResolvedValueOnce({ text: 'SIN_VOZ' })
      .mockRejectedValue(new Error('caído'));

    const unintelligible = await service.transcribePending([audio], gemini);
    const failed = await service.transcribePending([audio], gemini);

    expect(unintelligible).toEqual([audio]);
    expect(failed).toEqual([audio]);
    expect(update).not.toHaveBeenCalled();
  });

  it('no debe volver a transcribir ni tocar otros mensajes', async () => {
    const { service, gemini, generateContent } = build();
    const messages = [
      { ...audio, content: '[Audio transcripto]: hola' },
      { ...audio, senderType: SenderType.AGENT },
      { ...audio, mediaUrl: null },
    ];

    const result = await service.transcribePending(messages, gemini);

    expect(result).toEqual(messages);
    expect(generateContent).not.toHaveBeenCalled();
  });
});
