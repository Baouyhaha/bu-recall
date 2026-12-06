export type Rating = 'again' | 'hard' | 'good' | 'easy';

export type ScheduleState = 'new' | 'scheduled' | 'reinforcement' | 'learning' | 'archived';

export interface Topic {
  id: string;
  name: string;
  color: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}

export interface Card {
  id: string;
  topicId: string;
  front: string;
  back: string;
  frontImageId?: string | null;
  backImageId?: string | null;
  tags: string[];
  draft?: boolean;
  stage: number;
  dueAt: string;
  scheduleState: ScheduleState;
  lastRating?: Rating;
  lastReviewedAt?: string;
  reps: number;
  lapses: number;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}

export interface ReviewEvent {
  id: string;
  cardId: string;
  topicId: string;
  rating: Rating;
  reviewedAt: string;
  previousStage: number;
  nextStage: number;
  previousDueAt: string;
  nextDueAt: string;
  sessionId: string;
  final: boolean;
}

export interface StudySession {
  id: string;
  topicId: string;
  mode: 'due' | 'topic';
  startedAt: string;
  endedAt?: string;
  cardIds: string[];
  completedCardIds: string[];
  ratingCounts: Record<Rating, number>;
}

export interface AiGrade {
  score: number;
  summary: string;
  covered: string[];
  missing: string[];
  incorrect: string[];
  advice: string;
  provider: string;
  model: string;
  gradedAt: string;
}

export interface WriteBack {
  id: string;
  topicId?: string;
  sessionId?: string;
  prompt: string;
  content: string;
  aiGrade?: AiGrade;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}

export interface Settings {
  streakGoalDays: number;
  themeId: string;
  reminderEnabled: boolean;
  reminderTime: string;
  dueNotifyEnabled: boolean;
}

export interface AppData {
  topics: Topic[];
  cards: Card[];
  reviewEvents: ReviewEvent[];
  sessions: StudySession[];
  writeBacks: WriteBack[];
  settings: Settings;
}

export interface SessionItem {
  cardId: string;
  attempts: {
    again: boolean;
    hard: boolean;
  };
}

export const emptyData = (): AppData => ({
  topics: [],
  cards: [],
  reviewEvents: [],
  sessions: [],
  writeBacks: [],
  settings: {
    streakGoalDays: 14,
    themeId: 'dark',
    reminderEnabled: false,
    reminderTime: '20:00',
    dueNotifyEnabled: true
  }
});
