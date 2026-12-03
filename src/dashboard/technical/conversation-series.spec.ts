import { ConversationStatus } from '@prisma/client';
import { buildConversationSeries } from './conversation-series';

/** Hora argentina -> instante UTC (AR = UTC-3) */
const ar = (day: number, hour: number) =>
  new Date(Date.UTC(2026, 11, day, hour + 3));

describe('buildConversationSeries', () => {
  it('debe separar por día las conversaciones resueltas por la IA de las que necesitaron una persona', () => {
    const rows = [
      {
        createdAt: ar(2, 10),
        status: ConversationStatus.RESOLVED,
        agentMessages: 0,
      },
      {
        createdAt: ar(2, 11),
        status: ConversationStatus.RESOLVED,
        agentMessages: 3,
      },
      {
        createdAt: ar(3, 9),
        status: ConversationStatus.WAITING_AGENT,
        agentMessages: 0,
      },
    ];

    const result = buildConversationSeries(['2026-12-02', '2026-12-03'], rows);

    expect(result).toEqual([
      { day: '2026-12-02', aiOnly: 1, withHuman: 1 },
      { day: '2026-12-03', aiOnly: 0, withHuman: 1 },
    ]);
  });

  it('debe contar el día en hora argentina aunque en UTC ya sea el día siguiente', () => {
    const lateNight = {
      createdAt: ar(2, 23),
      status: ConversationStatus.BOT_HANDLING,
      agentMessages: 0,
    };

    const result = buildConversationSeries(
      ['2026-12-02', '2026-12-03'],
      [lateNight],
    );

    expect(result[0]).toEqual({ day: '2026-12-02', aiOnly: 1, withHuman: 0 });
  });
});
