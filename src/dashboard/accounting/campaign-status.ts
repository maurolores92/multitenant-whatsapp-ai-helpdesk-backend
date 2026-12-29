import {
  ArgentinaClock,
  argentinaInstant,
  parseTimeOfDay,
} from '../../accounting-outreach/argentina-clock';
import { campaignWindow } from '../../accounting-outreach/outreach-schedule.policy';

export type CampaignPhase =
  'NOT_CONFIGURED' | 'DISABLED' | 'UPCOMING' | 'RUNNING' | 'FINISHED';

export interface CampaignConfig {
  isEnabled: boolean;
  firstSendDay: number;
  sendDays: number;
  sendTimes: string[];
  lastRunAt: Date | null;
  lastRunSummary: string | null;
}

const nextMonthKey = (monthKey: string): string => {
  const [year, month] = monthKey.split('-').map(Number);
  return month === 12
    ? `${year + 1}-01`
    : `${year}-${String(month + 1).padStart(2, '0')}`;
};

const sortedMinutes = (sendTimes: string[]): number[] =>
  sendTimes
    .map(parseTimeOfDay)
    .filter((minutes): minutes is number => minutes !== null)
    .sort((a, b) => a - b);

/** Próximo horario de envío de la campaña a partir de ahora (hora argentina). */
const findNextSend = (
  config: CampaignConfig,
  clock: ArgentinaClock,
  times: number[],
): Date | null => {
  if (times.length === 0) return null;
  const { firstDay, lastDay } = campaignWindow(config, clock.monthKey);

  if (clock.day < firstDay)
    return argentinaInstant(clock.monthKey, firstDay, times[0]);
  if (clock.day <= lastDay) {
    const laterToday = times.find((minutes) => minutes > clock.minutes);
    if (laterToday !== undefined)
      return argentinaInstant(clock.monthKey, clock.day, laterToday);
    if (clock.day < lastDay)
      return argentinaInstant(clock.monthKey, clock.day + 1, times[0]);
  }
  const nextMonth = nextMonthKey(clock.monthKey);
  return argentinaInstant(
    nextMonth,
    campaignWindow(config, nextMonth).firstDay,
    times[0],
  );
};

const resolvePhase = (
  config: CampaignConfig | null,
  clock: ArgentinaClock,
): CampaignPhase => {
  if (!config) return 'NOT_CONFIGURED';
  if (!config.isEnabled) return 'DISABLED';
  const { firstDay, lastDay } = campaignWindow(config, clock.monthKey);
  if (clock.day < firstDay) return 'UPCOMING';
  return clock.day <= lastDay ? 'RUNNING' : 'FINISHED';
};

/** Estado de la campaña mensual de Contadores para el dashboard. */
export const resolveCampaignStatus = (
  config: CampaignConfig | null,
  clock: ArgentinaClock,
) => {
  const phase = resolvePhase(config, clock);
  if (!config) return { phase, nextSendAt: null, hasError: false };
  // Días de este mes (en meses cortos la campaña se adelanta)
  const { firstDay, lastDay } = campaignWindow(config, clock.monthKey);

  return {
    phase,
    firstSendDay: firstDay,
    lastDay,
    sendDays: config.sendDays,
    sendTimes: config.sendTimes,
    nextSendAt: config.isEnabled
      ? findNextSend(config, clock, sortedMinutes(config.sendTimes))
      : null,
    lastRunAt: config.lastRunAt,
    lastRunSummary: config.lastRunSummary,
    hasError: Boolean(config.lastRunSummary?.includes('Error')),
  };
};
