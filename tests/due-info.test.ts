import { describe, expect, it } from 'vitest';
import { computeDueInfo } from '../src/reminder';

const now = new Date('2026-10-04T10:00:00.000Z');

function card(dueAt: string, overrides: { deleted?: boolean; draft?: boolean } = {}) {
  return { dueAt, deleted: false, draft: false, ...overrides };
}

describe('computeDueInfo', () => {
  it('counts overdue cards and finds the earliest future due time', () => {
    const info = computeDueInfo(
      [
        card('2026-10-04T09:30:00.000Z'),
        card('2026-10-04T10:00:00.000Z'),
        card('2026-10-04T10:30:00.000Z'),
        card('2026-10-04T12:00:00.000Z')
      ],
      now
    );

    expect(info.dueCount).toBe(2);
    expect(info.nextDueAt).toBe('2026-10-04T10:30:00.000Z');
  });

  it('treats a reinforcement card due in 30 minutes as the next due time', () => {
    const info = computeDueInfo([card('2026-10-04T10:30:00.000Z')], now);

    expect(info).toEqual({ dueCount: 0, nextDueAt: '2026-10-04T10:30:00.000Z' });
  });

  it('returns null nextDueAt when every active card is already due', () => {
    const info = computeDueInfo([card('2026-10-03T10:00:00.000Z'), card('2026-10-04T09:00:00.000Z')], now);

    expect(info).toEqual({ dueCount: 2, nextDueAt: null });
  });

  it('ignores deleted, draft, and invalid cards', () => {
    const info = computeDueInfo(
      [
        card('2026-10-04T09:00:00.000Z', { deleted: true }),
        card('2026-10-04T09:00:00.000Z', { draft: true }),
        card('not-a-date'),
        card('2026-10-04T11:00:00.000Z')
      ],
      now
    );

    expect(info).toEqual({ dueCount: 0, nextDueAt: '2026-10-04T11:00:00.000Z' });
  });

  it('handles an empty card list', () => {
    expect(computeDueInfo([], now)).toEqual({ dueCount: 0, nextDueAt: null });
  });
});
