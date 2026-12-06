import { describe, expect, it } from 'vitest';
import { resolveRating } from '../src/scheduler';
import { parseBulkCards } from '../src/parser';
import { addCalendarDays, localDateKey } from '../src/utils';

describe('BU Recall scheduler', () => {
  const now = new Date('2026-10-04T04:00:00.000Z');

  it('schedules Good as a 30 minute reinforcement for the same card', () => {
    const decision = resolveRating({ stage: 0, scheduleState: 'new' }, 'good', now, {
      again: false,
      hard: false
    });
    expect(decision.final).toBe(true);
    expect(decision.scheduleState).toBe('reinforcement');
    expect(decision.nextDueAt).toBe('2026-10-04T04:30:00.000Z');
  });

  it('moves Hard to the end of the session and then to the next day after recovery', () => {
    const hard = resolveRating({ stage: 2, scheduleState: 'scheduled' }, 'hard', now, {
      again: false,
      hard: false
    });
    expect(hard.final).toBe(false);
    expect(hard.requeue).toBe('end');

    const recovered = resolveRating({ stage: 2, scheduleState: 'learning' }, 'easy', now, {
      again: false,
      hard: true
    });
    expect(recovered.final).toBe(true);
    expect(recovered.nextStage).toBe(2);
    expect(recovered.nextDueAt && localDateKey(recovered.nextDueAt)).toBe(localDateKey(addCalendarDays(now, 1)));
  });

  it('advances Easy through 1, 3, 7 and then fixed 14 day spacing', () => {
    expect(resolveRating({ stage: 0, scheduleState: 'new' }, 'easy', now, { again: false, hard: false }).nextStage).toBe(1);
    expect(resolveRating({ stage: 1, scheduleState: 'scheduled' }, 'easy', now, { again: false, hard: false }).nextStage).toBe(2);
    expect(resolveRating({ stage: 2, scheduleState: 'scheduled' }, 'easy', now, { again: false, hard: false }).nextStage).toBe(3);
    const mature = resolveRating({ stage: 3, scheduleState: 'scheduled' }, 'easy', now, {
      again: false,
      hard: false
    });
    expect(mature.nextStage).toBe(3);
    expect(localDateKey(mature.nextDueAt)).toBe(localDateKey(addCalendarDays(now, 14)));
  });
});

describe('BU Recall bulk parser', () => {
  it('parses one flashcard per line with inline tags', () => {
    const result = parseBulkCards('Widget là gì? | Là UI component #flutter #widget\nThiếu dấu tách');
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].tags).toEqual(['flutter', 'widget']);
    expect(result.issues).toHaveLength(1);
  });
});
