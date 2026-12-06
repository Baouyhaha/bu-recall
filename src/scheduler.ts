import type { Card, Rating, ScheduleState } from './types';
import { addCalendarDays, addMinutes } from './utils';

export interface RatingAttempts {
  again: boolean;
  hard: boolean;
}

export interface RatingDecision {
  final: boolean;
  requeue: 'again' | 'end' | null;
  nextStage: number;
  nextDueAt: string;
  scheduleState: ScheduleState;
  lapsesDelta: number;
}

export function nextEasySchedule(stage: number, now: Date): { nextStage: number; nextDueAt: string } {
  if (stage <= 0) return { nextStage: 1, nextDueAt: addCalendarDays(now, 1).toISOString() };
  if (stage === 1) return { nextStage: 2, nextDueAt: addCalendarDays(now, 3).toISOString() };
  if (stage === 2) return { nextStage: 3, nextDueAt: addCalendarDays(now, 7).toISOString() };
  return { nextStage: 3, nextDueAt: addCalendarDays(now, 14).toISOString() };
}

export function resolveRating(
  card: Pick<Card, 'stage' | 'scheduleState'>,
  rating: Rating,
  now: Date,
  attempts: RatingAttempts
): RatingDecision {
  const nextDay = addCalendarDays(now, 1).toISOString();

  if (rating === 'again') {
    return {
      final: false,
      requeue: 'again',
      nextStage: card.stage,
      nextDueAt: addMinutes(now, 10).toISOString(),
      scheduleState: 'learning',
      lapsesDelta: 1
    };
  }

  if (rating === 'hard') {
    if (attempts.hard) {
      return {
        final: false,
        requeue: 'again',
        nextStage: card.stage,
        nextDueAt: addMinutes(now, 10).toISOString(),
        scheduleState: 'learning',
        lapsesDelta: 1
      };
    }
    return {
      final: false,
      requeue: 'end',
      nextStage: card.stage,
      nextDueAt: now.toISOString(),
      scheduleState: 'learning',
      lapsesDelta: 0
    };
  }

  if (rating === 'good') {
    if (attempts.again || attempts.hard) {
      return {
        final: true,
        requeue: null,
        nextStage: attempts.again ? Math.max(0, card.stage - 1) : card.stage,
        nextDueAt: nextDay,
        scheduleState: 'scheduled',
        lapsesDelta: 0
      };
    }
    if (card.scheduleState === 'reinforcement') {
      return {
        final: true,
        requeue: null,
        nextStage: card.stage,
        nextDueAt: nextDay,
        scheduleState: 'scheduled',
        lapsesDelta: 0
      };
    }
    return {
      final: true,
      requeue: null,
      nextStage: card.stage,
      nextDueAt: addMinutes(now, 30).toISOString(),
      scheduleState: 'reinforcement',
      lapsesDelta: 0
    };
  }

  // easy
  if (attempts.again || attempts.hard) {
    return {
      final: true,
      requeue: null,
      nextStage: attempts.again ? Math.max(0, card.stage - 1) : card.stage,
      nextDueAt: nextDay,
      scheduleState: 'scheduled',
      lapsesDelta: 0
    };
  }

  const next = nextEasySchedule(card.stage, now);
  return {
    final: true,
    requeue: null,
    nextStage: next.nextStage,
    nextDueAt: next.nextDueAt,
    scheduleState: 'scheduled',
    lapsesDelta: 0
  };
}

export function stageLabel(stage: number): string {
  if (stage <= 0) return 'Mới';
  if (stage === 1) return 'Bậc 1 · 1 ngày';
  if (stage === 2) return 'Bậc 2 · 3 ngày';
  return 'Bậc 3 · 7 ngày / 2 tuần';
}

export function ratingConsequence(card: Pick<Card, 'stage' | 'scheduleState'>, rating: Rating): string {
  const now = new Date();
  const decision = resolveRating(card, rating, now, { again: false, hard: false });
  if (rating === 'again') return 'Hiện lại trong phiên';
  if (rating === 'hard') return 'Đẩy xuống cuối phiên';
  if (rating === 'good') return card.scheduleState === 'reinforcement' ? 'Hẹn ngày mai' : 'Kiểm tra sau 30 phút';
  const days = Math.max(1, Math.round((new Date(decision.nextDueAt).getTime() - now.getTime()) / 86400000));
  return `Hẹn sau ${days} ngày`;
}
