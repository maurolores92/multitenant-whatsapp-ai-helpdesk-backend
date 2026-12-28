import { parseEscalationOutput } from './escalation-output.parser';

describe('parseEscalationOutput', () => {
  const json =
    '{"shouldEscalate":true,"ticketAction":"CREATE","reason":"Atasco {A4}"}';

  it('debe separar la respuesta del pedido de ticket', () => {
    const raw = `Ya doy aviso.\nESCALATION_JSON: ${json}`;

    const result = parseEscalationOutput(raw);

    expect(result).toMatchObject({
      replyText: 'Ya doy aviso.',
      escalationPayload: { reason: 'Atasco {A4}' },
      isMalformed: false,
    });
  });

  it('debe aceptar marcas de código y texto después del JSON', () => {
    const raw = `Ya doy aviso.\n\`\`\`json\nESCALATION_JSON: ${json}\n\`\`\`\nSaludos.`;

    const result = parseEscalationOutput(raw);

    expect(result.replyText).toBe('Ya doy aviso.\nSaludos.');
    expect(result.escalationPayload?.shouldEscalate).toBe(true);
  });

  it.each([
    ['cortado', '{"shouldEscalate":true,"reason":"Ata'],
    ['inválido', '{shouldEscalate: si}'],
    ['ausente', ''],
    ['contradictorio', '{"shouldEscalate":false,"ticketAction":"CREATE"}'],
  ])(
    'debe marcar el pedido %s y no mostrarle el JSON al cliente',
    (_, payload) => {
      const raw = `Ya doy aviso.\nESCALATION_JSON: ${payload}`;

      const result = parseEscalationOutput(raw);

      expect(result).toEqual({
        replyText: 'Ya doy aviso.',
        escalationPayload: null,
        isMalformed: true,
      });
    },
  );

  it('debe devolver igual una respuesta sin ticket', () => {
    const raw = 'Probá apagar y prender el equipo.';

    const result = parseEscalationOutput(raw);

    expect(result).toEqual({
      replyText: raw,
      escalationPayload: null,
      isMalformed: false,
    });
  });
});
