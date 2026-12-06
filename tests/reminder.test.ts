import { describe, expect, it } from 'vitest';
import { isReminderMoment, parseTimeToMinutes, shouldFireReminder } from '../src/reminder';

describe('parseTimeToMinutes', () => {
  it('parses HH:MM and falls back to 20:00', () => {
    expect(parseTimeToMinutes('07:30')).toBe(450);
    expect(parseTimeToMinutes('20:00')).toBe(1200);
    expect(parseTimeToMinutes('abc')).toBe(1200);
  });
});

describe('shouldFireReminder', () => {
  const base = {
    enabled: true,
    nowMinutes: 21 * 60,
    reminderTime: '20:00',
    dueCount: 5,
    todayDone: false,
    lastFiredDateKey: null,
    todayKey: '2026-10-04'
  };

  it('fires after reminder time when cards are due', () => {
    expect(shouldFireReminder(base)).toBe(true);
  });

  it('does not fire twice per day', () => {
    expect(shouldFireReminder({ ...base, lastFiredDateKey: '2026-10-04' })).toBe(false);
  });

  it('does not fire before time, when done, or when nothing is due', () => {
    expect(shouldFireReminder({ ...base, nowMinutes: 19 * 60 })).toBe(false);
    expect(shouldFireReminder({ ...base, todayDone: true })).toBe(false);
    expect(shouldFireReminder({ ...base, dueCount: 0 })).toBe(false);
    expect(shouldFireReminder({ ...base, enabled: false })).toBe(false);
  });

  it('banner moment ignores the once-per-day firing flag', () => {
    const { lastFiredDateKey: _ignored, ...rest } = base;
    expect(isReminderMoment(rest)).toBe(true);
  });
});
