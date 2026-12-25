import { AgentArea } from '@prisma/client';

/** Tareas que hace el sistema en lugar de una persona. Los minutos son los de fábrica (ajustables por empresa). */
export const SAVINGS_TASKS = [
  {
    key: 'TS_AI_RESOLVED_CHAT',
    area: AgentArea.TECHNICAL_SERVICE,
    label: 'Chats resueltos por la IA sin intervención humana',
    defaultMinutes: 8,
  },
  {
    key: 'TS_AI_HANDOFF_DIAGNOSIS',
    area: AgentArea.TECHNICAL_SERVICE,
    label: 'Chats derivados a una persona con el diagnóstico ya hecho',
    defaultMinutes: 4,
  },
  {
    key: 'TS_AI_TICKET',
    area: AgentArea.TECHNICAL_SERVICE,
    label: 'Tickets de soporte creados por la IA',
    defaultMinutes: 3,
  },
  {
    key: 'SUPPLIES_AI_ORDER',
    area: AgentArea.TECHNICAL_SERVICE,
    label: 'Pedidos de insumos tomados por la IA',
    defaultMinutes: 4,
  },
  {
    key: 'ACC_OUTREACH_MESSAGE',
    area: AgentArea.ACCOUNTING,
    label: 'Mensajes automáticos enviados a clientes',
    defaultMinutes: 1.5,
  },
  {
    key: 'ACC_AUTO_COUNTER',
    area: AgentArea.ACCOUNTING,
    label: 'Contadores recibidos y cargados solos',
    defaultMinutes: 2,
  },
  {
    key: 'ACC_AI_PHOTO_COUNTER',
    area: AgentArea.ACCOUNTING,
    label: 'Contadores leídos de fotos por la IA',
    defaultMinutes: 1.5,
  },
] as const;

export type SavingsTaskKey = (typeof SAVINGS_TASKS)[number]['key'];

export const SAVINGS_TASK_KEYS = SAVINGS_TASKS.map((task) => task.key);

/** Minutos que se toman como máximo por tarea (evita cargas absurdas en la configuración). */
export const MAX_TASK_MINUTES = 240;

export type TaskCounts = Partial<Record<SavingsTaskKey, number>>;

export interface SavingsBreakdownItem {
  key: SavingsTaskKey;
  label: string;
  count: number;
  minutesPerTask: number;
  totalMinutes: number;
}

export interface SavingsResult {
  items: SavingsBreakdownItem[];
  totalMinutes: number;
  hours: number;
  /** Ahorro en pesos; null si la empresa no tiene cargado el costo por hora */
  money: number | null;
}

/** Minutos por tarea de la empresa: los de fábrica, reemplazados por los configurados que sean válidos. */
export const resolveTaskMinutes = (
  overrides: unknown,
): Record<SavingsTaskKey, number> => {
  const custom =
    overrides && typeof overrides === 'object'
      ? (overrides as Record<string, unknown>)
      : {};
  return Object.fromEntries(
    SAVINGS_TASKS.map((task) => {
      const value = custom[task.key];
      const valid =
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= MAX_TASK_MINUTES;
      return [task.key, valid ? value : task.defaultMinutes];
    }),
  ) as Record<SavingsTaskKey, number>;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Ahorro de un módulo: cada tarea hecha por el sistema vale los minutos que le llevaría a una persona.
 * El desglose es lo que se muestra en "¿Cómo se calcula?".
 */
export const computeSavings = (params: {
  area: AgentArea;
  counts: TaskCounts;
  taskMinutes: Record<SavingsTaskKey, number>;
  hourlyCost: number;
}): SavingsResult => {
  const items = SAVINGS_TASKS.filter((task) => task.area === params.area).map(
    (task) => {
      const count = params.counts[task.key] ?? 0;
      const minutesPerTask = params.taskMinutes[task.key];
      return {
        key: task.key,
        label: task.label,
        count,
        minutesPerTask,
        totalMinutes: round1(count * minutesPerTask),
      };
    },
  );
  const totalMinutes = round1(
    items.reduce((sum, item) => sum + item.totalMinutes, 0),
  );
  const hours = round1(totalMinutes / 60);
  return {
    items,
    totalMinutes,
    hours,
    money:
      params.hourlyCost > 0
        ? Math.round((totalMinutes / 60) * params.hourlyCost)
        : null,
  };
};
