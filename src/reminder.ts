import type { Card } from './types';

export interface DueInfo {
  dueCount: number;
  nextDueAt: string | null;
}

export function computeDueInfo(
  cards: Array<Pick<Card, 'dueAt' | 'deleted' | 'draft'>>,
  now = new Date()
): DueInfo {
  const nowTime = now.getTime();
  let dueCount = 0;
  let nextDueTime: number | null = null;

  for (const card of cards) {
    if (card.deleted || card.draft) continue;
    const dueTime = new Date(card.dueAt).getTime();
    if (!Number.isFinite(dueTime)) continue;
    if (dueTime <= nowTime) {
      dueCount += 1;
    } else if (nextDueTime === null || dueTime < nextDueTime) {
      nextDueTime = dueTime;
    }
  }

  return {
    dueCount,
    nextDueAt: nextDueTime === null ? null : new Date(nextDueTime).toISOString()
  };
}

export function parseTimeToMinutes(value: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return 20 * 60;
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return hours * 60 + minutes;
}

export interface ReminderCheck {
  enabled: boolean;
  nowMinutes: number;
  reminderTime: string;
  dueCount: number;
  todayDone: boolean;
  lastFiredDateKey: string | null;
  todayKey: string;
}

export function shouldFireReminder(check: ReminderCheck): boolean {
  if (!check.enabled) return false;
  if (check.dueCount <= 0) return false;
  if (check.todayDone) return false;
  if (check.lastFiredDateKey === check.todayKey) return false;
  return check.nowMinutes >= parseTimeToMinutes(check.reminderTime);
}

export function isReminderMoment(check: Omit<ReminderCheck, 'lastFiredDateKey'>): boolean {
  if (!check.enabled) return false;
  if (check.dueCount <= 0) return false;
  if (check.todayDone) return false;
  return check.nowMinutes >= parseTimeToMinutes(check.reminderTime);
}
