import { AgentArea } from '@prisma/client';
import { computeSavings, resolveTaskMinutes } from './savings-tasks';

describe('resolveTaskMinutes', () => {
  it('usa los minutos de fábrica si no hay configuración', () => {
    const minutes = resolveTaskMinutes(null);
    expect(minutes.TS_AI_RESOLVED_CHAT).toBe(8);
    expect(minutes.ACC_OUTREACH_MESSAGE).toBe(1.5);
  });

  it('reemplaza solo los valores válidos', () => {
    const minutes = resolveTaskMinutes({
      TS_AI_RESOLVED_CHAT: 10,
      TS_AI_TICKET: -1,
      ACC_AUTO_COUNTER: 'mucho',
      SUPPLIES_AI_ORDER: 9999,
    });
    expect(minutes.TS_AI_RESOLVED_CHAT).toBe(10);
    expect(minutes.TS_AI_TICKET).toBe(3);
    expect(minutes.ACC_AUTO_COUNTER).toBe(2);
    expect(minutes.SUPPLIES_AI_ORDER).toBe(4);
  });
});

describe('computeSavings', () => {
  it('suma los minutos de cada tarea del módulo y los pasa a horas y pesos', () => {
    const result = computeSavings({
      area: AgentArea.TECHNICAL_SERVICE,
      counts: {
        TS_AI_RESOLVED_CHAT: 30,
        TS_AI_TICKET: 20,
        ACC_AUTO_COUNTER: 99,
      },
      taskMinutes: resolveTaskMinutes(null),
      hourlyCost: 6000,
    });

    expect(result.items.map((item) => item.key)).toEqual([
      'TS_AI_RESOLVED_CHAT',
      'TS_AI_HANDOFF_DIAGNOSIS',
      'TS_AI_TICKET',
      'SUPPLIES_AI_ORDER',
    ]);
    expect(result.totalMinutes).toBe(300);
    expect(result.hours).toBe(5);
    expect(result.money).toBe(30000);
  });

  it('no muestra pesos si no hay costo por hora cargado', () => {
    const result = computeSavings({
      area: AgentArea.ACCOUNTING,
      counts: { ACC_OUTREACH_MESSAGE: 3 },
      taskMinutes: resolveTaskMinutes(null),
      hourlyCost: 0,
    });

    expect(result.totalMinutes).toBe(4.5);
    expect(result.money).toBeNull();
  });
});
