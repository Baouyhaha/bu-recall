import { migrateCardImageIds } from './images';
import { emptyData, type AppData } from './types';

const LOCAL_PREFIX = 'bu-recall:v1:';

export function localKey(scope: string): string {
  return `${LOCAL_PREFIX}${scope}`;
}

export function loadLocal(scope: string): AppData {
  try {
    const raw = localStorage.getItem(localKey(scope));
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw) as Partial<AppData>;
    const cards = Array.isArray(parsed.cards) ? parsed.cards.map((card) => migrateCardImageIds(card)) : [];
    return {
      ...emptyData(),
      ...parsed,
      cards,
      settings: { ...emptyData().settings, ...(parsed.settings ?? {}) }
    };
  } catch {
    return emptyData();
  }
}

export function saveLocal(scope: string, data: AppData): void {
  localStorage.setItem(localKey(scope), JSON.stringify(data));
}

export function collectionNameFor(kind: keyof AppData): string | null {
  if (kind === 'topics') return 'topics';
  if (kind === 'cards') return 'cards';
  if (kind === 'reviewEvents') return 'reviewEvents';
  if (kind === 'sessions') return 'sessions';
  if (kind === 'writeBacks') return 'writeBacks';
  return null;
}
