import type { User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import {
  AI_MODEL_SUGGESTIONS,
  AI_PROVIDER_DEFAULT_MODEL,
  gradeWriteBack,
  loadAiSettings,
  saveAiSettings,
  testAiConnection,
  type AiProvider,
  type AiSettings
} from './ai';
import { parseBulkCards, parseTags, extractInlineTags } from './parser';
import {
  compressImage,
  dataUrlToBlob,
  deleteLocalImage,
  getLocalImage,
  listLocalImages,
  makeCardImageDocument,
  markLocalImageSynced,
  migrateCardImageIds,
  saveLocalImage,
  saveLocalImageWithId
} from './images';
import { resolveTopicSelection } from './form-state';
import {
  loadPushConfig,
  refreshPushSchedule,
  reportDueInfo,
  savePushConfig,
  sendTestPush,
  subscribeToPush,
  unsubscribeFromPush,
  type PushConfig
} from './push';
import { computeDueInfo, isReminderMoment, shouldFireReminder } from './reminder';
import { ratingConsequence, resolveRating, stageLabel } from './scheduler';
import { pickMilestoneSticker, pickSticker, stickerPath, STICKERS } from './stickers';
import { loadLocal, saveLocal } from './store';
import type { AiGrade, AppData, Card, Rating, ReviewEvent, SessionItem, StudySession, Topic, WriteBack } from './types';
import { clampText, escapeHtml, formatDateTime, formatDue, localDateKey, nowIso, uid } from './utils';
import './styles.css';

interface ThemeDef {
  id: string;
  name: string;
  vars: Record<string, string>;
}

const THEMES: ThemeDef[] = [
  {
    id: 'dark',
    name: 'Dark',
    vars: {
      '--bg': '#0b1020',
      '--surface': '#12172b',
      '--surface-2': '#1a2140',
      '--text': '#eef2ff',
      '--muted': '#9aa5c7',
      '--accent': '#38bdf8',
      '--accent-2': '#a78bfa',
      '--success': '#34d399',
      '--warning': '#fbbf24',
      '--danger': '#fb7185',
      '--border': 'rgba(148, 163, 255, 0.18)',
      '--shadow': '0 18px 50px rgba(0,0,0,0.32)'
    }
  },
  {
    id: 'light',
    name: 'Light',
    vars: {
      '--bg': '#f6f7fb',
      '--surface': '#ffffff',
      '--surface-2': '#edf1ff',
      '--text': '#172033',
      '--muted': '#64708c',
      '--accent': '#2563eb',
      '--accent-2': '#7c3aed',
      '--success': '#059669',
      '--warning': '#d97706',
      '--danger': '#e11d48',
      '--border': 'rgba(37, 99, 235, 0.16)',
      '--shadow': '0 16px 42px rgba(30, 41, 82, 0.12)'
    }
  },
  {
    id: 'ocean',
    name: 'Ocean',
    vars: {
      '--bg': '#062a33',
      '--surface': '#0b3b47',
      '--surface-2': '#105263',
      '--text': '#ecfeff',
      '--muted': '#a5d8e6',
      '--accent': '#2dd4bf',
      '--accent-2': '#38bdf8',
      '--success': '#4ade80',
      '--warning': '#facc15',
      '--danger': '#fb7185',
      '--border': 'rgba(45, 212, 191, 0.22)',
      '--shadow': '0 18px 50px rgba(0,0,0,0.3)'
    }
  }
];

const AI_GRADE_PRESETS: Array<{ id: string; label: string; text: string }> = [
  {
    id: 'lenient',
    label: 'Theo ý chính',
    text: 'Chấm theo ý chính, bỏ qua lỗi chính tả và cách diễn đạt. Chỉ trừ điểm khi thiếu ý quan trọng hoặc hiểu sai khái niệm.'
  },
  {
    id: 'exam',
    label: 'Như đi thi',
    text: 'Chấm như đi thi vấn đáp: bắt buộc đúng thuật ngữ chuyên ngành. Thiếu ý nào liệt kê ý đó; viết sai khái niệm phải giải thích lại ý đúng thật ngắn gọn.'
  },
  {
    id: 'code',
    label: 'Thẻ lập trình',
    text: 'Với thẻ về code/lập trình: chỉ tính là nắm ý khi bài viết nhắc được cú pháp, tên hàm, widget hoặc ví dụ minh họa. Chỉ rõ lỗi cú pháp nếu viết sai.'
  }
];

const TOPIC_COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#2dd4bf', '#f472b6', '#93c5fd'];
const NAV_ITEMS = [
  { id: 'recall', label: 'Recall', icon: '✍️' },
  { id: 'flashcards', label: 'Flashcard', icon: '🗂️' },
  { id: 'review', label: 'Ôn tập', icon: '⏰' },
  { id: 'timeline', label: 'Timeline', icon: '🕘' },
  { id: 'insights', label: 'Insights', icon: '📊' },
  { id: 'settings', label: 'Cài đặt', icon: '⚙️' }
] as const;

type TabId = (typeof NAV_ITEMS)[number]['id'];

interface ActiveSessionState {
  id: string;
  topicId: string;
  mode: 'due' | 'topic';
  queue: SessionItem[];
  flipped: boolean;
  completed: string[];
  counts: Record<Rating, number>;
  startedAt: string;
  initialCardIds: string[];
}

interface WriteBackDraft {
  topicId: string;
  sessionId?: string;
  showAnswers: boolean;
  content: string;
  aiGrade?: AiGrade;
}

interface PendingDelete {
  kind: 'card' | 'topic';
  id: string;
  label: string;
}

let scope = 'guest';
let data: AppData = loadLocal(scope);
let currentUser: User | null = null;
let activeTab: TabId = 'recall';
let createMode: 'single' | 'bulk' = 'bulk';
let parsedPreview: ReturnType<typeof parseBulkCards> | null = null;
let bulkTextCache = '';
let newTopicNameCache = '';
let createTopicId = '';
let createTagsCache = '';
let createSingleFrontCache = '';
let createSingleBackCache = '';
let editTopicId = '';
let editTagsCache = '';
let editSingleFrontCache = '';
let editSingleBackCache = '';
type ImageSide = 'front' | 'back';
interface ImageTarget {
  context: 'single' | 'preview';
  side: ImageSide;
  index?: number;
}
let createFrontImageId: string | null = null;
let createBackImageId: string | null = null;
let editFrontImageId: string | null = null;
let editBackImageId: string | null = null;
const previewImages = new Map<number, { front: string | null; back: string | null }>();
let activeImageTarget: ImageTarget | null = null;
const imageUrlCache = new Map<string, string>();
const imageLoadsInFlight = new Set<string>();
const imageRetryAfter = new Map<string, number>();
let uploadingImages = false;
let editingCardId: string | null = null;
let libraryTopicId = 'all';
let timelineFilter = 'all';
let insightsPeriod: 'day' | 'week' | 'month' | 'year' = 'week';
let activeSession: ActiveSessionState | null = null;
let sessionSummary: { sessionId: string; topicId: string; counts: Record<Rating, number>; completed: string[] } | null = null;
let writeBackDraft: WriteBackDraft | null = null;
let aiSettings: AiSettings = loadAiSettings();
let aiGrading = false;
let aiTestMessage = '';
let pushConfig: PushConfig = loadPushConfig();
let pushMessage = '';
let pendingDelete: PendingDelete | null = null;
let suppressDeleteConfirm = false;
let syncStatus: 'local' | 'syncing' | 'synced' | 'offline' | 'error' = 'local';
let toast = '';
let cloudUnsubscribers: Array<() => void> = [];

type CloudModule = typeof import('./firebase') & typeof import('./cloud-store');
let cloudPromise: Promise<CloudModule> | null = null;
let cloudApi: CloudModule | null = null;
let cloudDb: Firestore | null = null;

function loadCloud(): Promise<CloudModule> {
  cloudPromise ??= Promise.all([import('./firebase'), import('./cloud-store')]).then(([firebaseModule, cloudStore]) => {
    const api: CloudModule = { ...firebaseModule, ...cloudStore };
    cloudApi = api;
    cloudDb = firebaseModule.db;
    return api;
  });
  return cloudPromise;
}

async function withCloud<T>(run: (api: CloudModule, firestore: Firestore) => Promise<T>): Promise<T | undefined> {
  try {
    const api = await loadCloud();
    if (!cloudDb) return undefined;
    return await run(api, cloudDb);
  } catch {
    return undefined;
  }
}

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Missing #app root');

applyTheme();
render();
void reportCurrentDueInfo();
void processCardImages();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

void initCloudAuth();

async function initCloudAuth(): Promise<void> {
  try {
    const cloud = await loadCloud();
    cloud.watchAuth((user) => {
      cloudUnsubscribers.forEach((unsubscribe) => unsubscribe());
      cloudUnsubscribers = [];
      currentUser = user;
      suppressDeleteConfirm = false;
      pendingDelete = null;
      scope = user ? user.uid : 'guest';
      data = loadLocal(scope);
      syncStatus = user ? 'syncing' : 'local';
      applyTheme();
      if (user) {
        subscribeCloud();
        window.setTimeout(() => {
          void pushAllLocal();
          void processCardImages();
        }, 900);
      }
      render();
      void reportCurrentDueInfo();
    });
  } catch (error) {
    console.error(error);
  }
}

window.addEventListener('online', () => {
  if (currentUser) {
    syncStatus = 'syncing';
    void pushAllLocal();
  }
  void processCardImages();
  render();
});
window.addEventListener('offline', () => {
  syncStatus = currentUser ? 'offline' : 'local';
  render();
});
window.setInterval(() => {
  void maybeFireReminder();
}, 60000);
window.setInterval(() => {
  void reportCurrentDueInfo();
}, 15 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void maybeFireReminder();
});

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const actionEl = target.closest<HTMLElement>('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;
  if (!action) return;

  switch (action) {
    case 'nav':
      activeTab = (actionEl.dataset.tab as TabId) ?? 'recall';
      render();
      break;
    case 'sign-in':
      void handleSignIn();
      break;
    case 'sign-out':
      void handleSignOut();
      break;
    case 'create-topic':
      createTopicFromForm();
      break;
    case 'set-create-mode':
      syncCreateFormFromDom();
      createMode = actionEl.dataset.mode === 'single' ? 'single' : 'bulk';
      render();
      break;
    case 'create-single-card':
      createSingleCard();
      break;
    case 'parse-bulk':
      parseBulkFromForm();
      break;
    case 'save-bulk':
      saveBulkCards();
      break;
    case 'start-topic-session':
      startSession(actionEl.dataset.topicId ?? '', 'topic');
      break;
    case 'start-due-session':
      startSession(actionEl.dataset.topicId ?? '', 'due');
      break;
    case 'flip-card':
      if (activeSession) {
        activeSession.flipped = !activeSession.flipped;
        render();
      }
      break;
    case 'rate-card':
      rateCurrentCard((actionEl.dataset.rating as Rating) ?? 'good');
      break;
    case 'exit-session':
      exitSession();
      break;
    case 'close-summary':
      sessionSummary = null;
      activeTab = 'review';
      render();
      break;
    case 'open-writeback':
      writeBackDraft = {
        topicId: actionEl.dataset.topicId ?? '',
        sessionId: actionEl.dataset.sessionId || undefined,
        showAnswers: false,
        content: ''
      };
      render();
      break;
    case 'close-writeback':
      writeBackDraft = null;
      render();
      break;
    case 'toggle-writeback-answers':
      if (writeBackDraft) {
        writeBackDraft.content =
          document.querySelector<HTMLTextAreaElement>('#writeback-content')?.value ?? writeBackDraft.content;
        writeBackDraft.showAnswers = !writeBackDraft.showAnswers;
        render();
      }
      break;
    case 'grade-writeback':
      void handleGradeWriteBack();
      break;
    case 'save-writeback':
      saveWriteBackFromForm();
      break;
    case 'save-ai-settings':
      saveAiSettingsFromForm();
      break;
    case 'set-ai-preset': {
      const preset = AI_GRADE_PRESETS.find((item) => item.id === actionEl.dataset.preset);
      const textarea = document.querySelector<HTMLTextAreaElement>('#ai-custom');
      if (preset && textarea) {
        textarea.value = preset.text;
        textarea.focus();
      }
      break;
    }
    case 'test-ai-connection':
      void handleTestAiConnection();
      break;
    case 'edit-card':
      startEditCard(actionEl.dataset.cardId ?? '');
      break;
    case 'cancel-edit':
      clearEditDraft();
      render();
      break;
    case 'delete-card':
      requestDelete('card', actionEl.dataset.cardId ?? '');
      break;
    case 'delete-topic':
      requestDelete('topic', actionEl.dataset.topicId ?? '');
      break;
    case 'confirm-delete': {
      const silence = document.querySelector<HTMLInputElement>('#delete-silence')?.checked ?? false;
      if (silence) suppressDeleteConfirm = true;
      const target = pendingDelete;
      pendingDelete = null;
      if (target) performDelete(target.kind, target.id);
      else render();
      break;
    }
    case 'cancel-delete':
      pendingDelete = null;
      render();
      break;
    case 'request-notification-permission':
      void handleRequestNotificationPermission();
      break;
    case 'test-notification':
      void handleTestNotification();
      break;
    case 'save-push-config':
      savePushConfigFromForm();
      break;
    case 'subscribe-push':
      void handleSubscribePush();
      break;
    case 'unsubscribe-push':
      void handleUnsubscribePush();
      break;
    case 'test-push':
      void handleSendTestPush();
      break;
    case 'dismiss-reminder':
      localStorage.setItem(reminderStorageKey('reminder-dismissed'), localDateKey(new Date()));
      render();
      break;
    case 'export-backup':
      exportBackup();
      break;
    case 'image-choose': {
      const input = document.querySelector<HTMLInputElement>(`#${imageInputId(targetFromDataset(actionEl))}`);
      input?.click();
      break;
    }
    case 'image-paste': {
      const target = targetFromDataset(actionEl);
      activeImageTarget = target;
      void (async () => {
        try {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            const type = item.types.find((entry) => entry.startsWith('image/'));
            if (type) {
              await attachImageBlob(await item.getType(type), target);
              return;
            }
          }
          showToast('Clipboard chưa có ảnh. Anh copy ảnh rồi bấm vào ô ảnh và nhấn Ctrl+V, hoặc dùng nút Chọn ảnh nhé.');
        } catch {
          showToast('Trình duyệt chưa cho đọc clipboard. Anh bấm vào ô ảnh rồi nhấn Ctrl+V, hoặc dùng nút Chọn ảnh nhé.');
        }
      })();
      break;
    }
    case 'image-remove': {
      const target = targetFromDataset(actionEl);
      setImageIdForTarget(target, null);
      render();
      break;
    }
    case 'reset-local':
      resetLocal();
      break;
    case 'sync-now':
      if (currentUser) void pushAllLocal();
      render();
      break;
  }
});

document.addEventListener('input', (event) => {
  const target = event.target as HTMLElement;
  const value = (target as HTMLInputElement | HTMLTextAreaElement).value ?? '';

  switch (target.id) {
    case 'new-topic-name':
      newTopicNameCache = value;
      break;
    case 'card-tags':
      if (editingCardId) editTagsCache = value;
      else createTagsCache = value;
      break;
    case 'single-front':
      if (editingCardId) editSingleFrontCache = value;
      else createSingleFrontCache = value;
      break;
    case 'single-back':
      if (editingCardId) editSingleBackCache = value;
      else createSingleBackCache = value;
      break;
    case 'bulk-text':
      bulkTextCache = value;
      break;
  }
});

document.addEventListener('change', (event) => {
  const target = event.target as HTMLElement;

  if ((target as HTMLElement).dataset.imageInput !== undefined) {
    const input = target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void attachImageBlob(file, targetFromDataset(target));
    input.value = '';
    return;
  }

  const change = target.dataset.change;
  if (!change) return;

  if (change === 'create-topic') {
    const value = (target as HTMLSelectElement).value;
    if (editingCardId) editTopicId = value;
    else createTopicId = value;
  }
  if (change === 'theme') {
    data.settings.themeId = (target as HTMLSelectElement).value;
    persist();
    applyTheme();
    render();
  }
  if (change === 'streak-goal') {
    data.settings.streakGoalDays = Number((target as HTMLSelectElement).value);
    persist();
    render();
  }
  if (change === 'library-topic') {
    libraryTopicId = (target as HTMLSelectElement).value;
    render();
  }
  if (change === 'timeline-filter') {
    timelineFilter = (target as HTMLSelectElement).value;
    render();
  }
  if (change === 'insights-period') {
    insightsPeriod = (target as HTMLSelectElement).value as typeof insightsPeriod;
    render();
  }
  if (change === 'reminder-enabled') {
    data.settings.reminderEnabled = (target as HTMLInputElement).checked;
    persist();
    void refreshPushSchedule(pushConfig, data.settings.reminderTime);
    render();
  }
  if (change === 'reminder-time') {
    data.settings.reminderTime = (target as HTMLInputElement).value || '20:00';
    persist();
    void refreshPushSchedule(pushConfig, data.settings.reminderTime);
    render();
  }
  if (change === 'due-notify-enabled') {
    data.settings.dueNotifyEnabled = (target as HTMLInputElement).checked;
    persist();
    void reportCurrentDueInfo();
    render();
  }
  if (change === 'ai-provider') {
    const provider = ((target as HTMLSelectElement).value === 'openai' ? 'openai' : 'gemini') as AiProvider;
    aiSettings.provider = provider;
    if (!AI_MODEL_SUGGESTIONS[provider].includes(aiSettings.model)) {
      aiSettings.model = AI_PROVIDER_DEFAULT_MODEL[provider];
    }
    saveAiSettings(aiSettings);
    aiTestMessage = '';
    render();
  }
  if (change === 'import-backup') {
    const input = target as HTMLInputElement;
    if (input.files?.[0]) void importBackup(input.files[0]);
  }
});

document.addEventListener('focusin', (event) => {
  const slot = (event.target as HTMLElement).closest<HTMLElement>('[data-image-slot]');
  if (slot) activeImageTarget = targetFromDataset(slot);
});

document.addEventListener('paste', (event) => {
  if (!activeImageTarget) return;
  const active = document.activeElement as HTMLElement | null;
  const typingInField =
    active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && !active.closest('[data-image-slot]');
  if (typingInField) return;
  const item = [...(event.clipboardData?.items ?? [])].find((entry) => entry.type.startsWith('image/'));
  const file = item?.getAsFile();
  if (!file) return;
  event.preventDefault();
  void attachImageBlob(file, activeImageTarget);
});

function applyTheme(): void {
  const theme = THEMES.find((item) => item.id === data.settings.themeId) ?? THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  for (const [key, value] of Object.entries(theme.vars)) {
    document.documentElement.style.setProperty(key, value);
  }
}

function persist(): void {
  saveLocal(scope, data);
}

function showToast(message: string): void {
  toast = message;
  render();
  window.setTimeout(() => {
    if (toast === message) {
      toast = '';
      render();
    }
  }, 3400);
}

async function handleSignIn(): Promise<void> {
  try {
    const cloud = await loadCloud();
    await cloud.signInWithGoogle();
  } catch (error) {
    console.error(error);
    showToast('Chưa đăng nhập được. Anh kiểm tra mạng hoặc popup đăng nhập nhé.');
  }
}

async function handleSignOut(): Promise<void> {
  try {
    const cloud = await loadCloud();
    await cloud.signOutGoogle();
  } catch (error) {
    console.error(error);
  }
}

function subscribeCloud(): void {
  if (!currentUser || !cloudApi || !cloudDb) return;
  const api = cloudApi;
  const firestore = cloudDb;
  const uidValue = currentUser.uid;
  const pairs: Array<[string, keyof AppData]> = [
    ['topics', 'topics'],
    ['cards', 'cards'],
    ['reviewEvents', 'reviewEvents'],
    ['sessions', 'sessions'],
    ['writeBacks', 'writeBacks']
  ];

  for (const [collectionName, key] of pairs) {
    const unsubscribe = api.subscribeUserCollection(
      firestore,
      uidValue,
      collectionName,
      (items) => {
        const incoming =
          key === 'cards' ? (items as Card[]).map((card) => migrateCardImageIds(card)) : items;
        const before = JSON.stringify(data[key]);
        const merged = mergeItems(data[key] as Array<{ id: string }>, incoming as Array<{ id: string }>);
        if (JSON.stringify(merged) !== before) {
          (data[key] as Array<{ id: string }>) = merged as never;
          persist();
          render();
          if (key === 'cards') {
            void reportCurrentDueInfo();
            void processCardImages();
          }
        }
      },
      () => {
        syncStatus = navigator.onLine ? 'error' : 'offline';
        render();
      }
    );
    cloudUnsubscribers.push(unsubscribe);
  }
}

function mergeItems<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
      continue;
    }
    const existingTime = Date.parse((existing as { updatedAt?: string }).updatedAt ?? '') || 0;
    const remoteTime = Date.parse((item as { updatedAt?: string }).updatedAt ?? '') || 0;
    map.set(item.id, remoteTime >= existingTime ? item : existing);
  }
  return [...map.values()];
}

async function pushAllLocal(): Promise<void> {
  if (!currentUser) return;
  syncStatus = 'syncing';
  render();
  try {
    const uidValue = currentUser.uid;
    const result = await withCloud(async (api, firestore) => {
      const jobs: Array<Promise<void>> = [];
      for (const topic of data.topics) jobs.push(api.syncDocument(firestore, uidValue, 'topics', topic.id, topic));
      for (const card of data.cards) jobs.push(api.syncDocument(firestore, uidValue, 'cards', card.id, card));
      for (const event of data.reviewEvents) jobs.push(api.syncDocument(firestore, uidValue, 'reviewEvents', event.id, event));
      for (const session of data.sessions) jobs.push(api.syncDocument(firestore, uidValue, 'sessions', session.id, session));
      for (const item of data.writeBacks) jobs.push(api.syncDocument(firestore, uidValue, 'writeBacks', item.id, item));
      await Promise.all(jobs);
      return jobs.length;
    });
    syncStatus = result === undefined ? (navigator.onLine ? 'error' : 'offline') : 'synced';
  } catch (error) {
    console.error(error);
    syncStatus = navigator.onLine ? 'error' : 'offline';
  }
  render();
}

function syncItem(collectionName: string, item: { id: string }): void {
  persist();
  if (collectionName === 'cards') void reportCurrentDueInfo();
  if (!currentUser) return;
  syncStatus = navigator.onLine ? 'syncing' : 'offline';
  const uidValue = currentUser.uid;
  void withCloud((api, firestore) => api.syncDocument(firestore, uidValue, collectionName, item.id, item))
    .then((result) => {
      syncStatus = result === undefined ? (navigator.onLine ? 'error' : 'offline') : 'synced';
      render();
    })
    .catch(() => {
      syncStatus = navigator.onLine ? 'error' : 'offline';
      render();
    });
}

function syncDelete(collectionName: string, item: { id: string }): void {
  persist();
  if (!currentUser) return;
  const uidValue = currentUser.uid;
  void withCloud((api, firestore) => api.deleteCloudDocument(firestore, uidValue, collectionName, item.id)).catch(() => {
    syncStatus = navigator.onLine ? 'error' : 'offline';
    render();
  });
}

// ---- Ảnh thẻ (blob local trong IndexedDB + document riêng trong Firestore) ----

function cacheImageBlob(imageId: string, blob: Blob): string {
  const cached = imageUrlCache.get(imageId);
  if (cached) return cached;
  const url = URL.createObjectURL(blob);
  imageUrlCache.set(imageId, url);
  return url;
}

async function ensureCardImageLoaded(imageId: string): Promise<void> {
  if (imageUrlCache.has(imageId) || imageLoadsInFlight.has(imageId)) return;
  if ((imageRetryAfter.get(imageId) ?? 0) > Date.now()) return;
  imageLoadsInFlight.add(imageId);
  try {
    const localBlob = await getLocalImage(imageId).catch(() => null);
    if (localBlob) {
      cacheImageBlob(imageId, localBlob);
      return;
    }

    if (currentUser) {
      const ownerUid = currentUser.uid;
      const image = await withCloud((api, firestore) => api.getCardImageDocument(firestore, ownerUid, imageId));
      if (image?.dataUrl) {
        const blob = dataUrlToBlob(image.dataUrl);
        await saveLocalImageWithId(imageId, blob, true).catch(() => undefined);
        cacheImageBlob(imageId, blob);
        return;
      }
    }

    imageRetryAfter.set(imageId, Date.now() + 30_000);
  } catch {
    imageRetryAfter.set(imageId, Date.now() + 30_000);
  } finally {
    imageLoadsInFlight.delete(imageId);
    if (imageUrlCache.has(imageId)) render();
  }
}

/** URL hiển thị cho một ảnh: ưu tiên blob local; chưa có thì tải document Firestore rồi cache lại. */
function cardImageSrc(imageId?: string | null): string {
  if (!imageId) return '';
  const cached = imageUrlCache.get(imageId);
  if (cached) return cached;
  void ensureCardImageLoaded(imageId);
  return '';
}

/** Xoá hẳn một ảnh (cache local + document Firestore) theo kiểu best-effort. */
function deleteCardImage(imageId?: string | null): void {
  if (!imageId) return;
  const cached = imageUrlCache.get(imageId);
  if (cached) URL.revokeObjectURL(cached);
  imageUrlCache.delete(imageId);
  imageRetryAfter.delete(imageId);
  void deleteLocalImage(imageId).catch(() => undefined);
  if (currentUser) {
    const ownerUid = currentUser.uid;
    void withCloud(async (api, firestore) => {
      await api.deleteCloudDocument(firestore, ownerUid, 'cardImages', imageId);
      return true;
    }).catch(() => undefined);
  }
}

/** Hàng đợi ghi ảnh chờ vào Firestore: chạy khi mở app, online lại, đăng nhập xong, sau khi thêm ảnh. */
async function processCardImages(): Promise<void> {
  if (uploadingImages || !currentUser || !navigator.onLine) return;
  const records = await listLocalImages().catch(() => []);
  const pending = records.filter((record) => !record.synced);
  if (!pending.length) return;

  uploadingImages = true;
  try {
    const ownerUid = currentUser.uid;
    for (const record of pending) {
      try {
        const existing = await withCloud((api, firestore) =>
          api.getCardImageDocument(firestore, ownerUid, record.id)
        );
        const image = await makeCardImageDocument(
          record.blob,
          existing?.createdAt ?? new Date(record.createdAt).toISOString(),
          nowIso()
        );
        const synced = await withCloud(async (api, firestore) => {
          await api.syncDocument(firestore, ownerUid, 'cardImages', record.id, image);
          return true;
        });
        if (!synced) continue;
        await markLocalImageSynced(record.id).catch(() => undefined);
        imageRetryAfter.delete(record.id);
      } catch {
        // Ảnh lỗi vẫn ở trạng thái chờ và sẽ được thử lại ở lần kích hoạt sau.
      }
    }
  } finally {
    uploadingImages = false;
  }
}

function imageInputId(target: ImageTarget): string {
  return `image-input-${target.context}-${target.side}-${target.index ?? 'x'}`;
}

function imageIdForTarget(target: ImageTarget): string | null {
  if (target.context === 'preview') {
    const entry = previewImages.get(target.index ?? 0);
    return target.side === 'front' ? (entry?.front ?? null) : (entry?.back ?? null);
  }
  if (editingCardId) return target.side === 'front' ? editFrontImageId : editBackImageId;
  return target.side === 'front' ? createFrontImageId : createBackImageId;
}

function setImageIdForTarget(target: ImageTarget, imageId: string | null): void {
  const previous = imageIdForTarget(target);
  // Ảnh nháp chưa lưu (form tạo mới / xem trước) bị thay hoặc gỡ: xoá blob chờ để khỏi mồ côi.
  const unsavedContext = target.context === 'preview' || !editingCardId;
  if (previous && unsavedContext && previous !== imageId) deleteCardImage(previous);
  if (target.context === 'preview') {
    const entry = previewImages.get(target.index ?? 0) ?? { front: null, back: null };
    entry[target.side] = imageId;
    previewImages.set(target.index ?? 0, entry);
    return;
  }
  if (editingCardId) {
    if (target.side === 'front') editFrontImageId = imageId;
    else editBackImageId = imageId;
  } else if (target.side === 'front') createFrontImageId = imageId;
  else createBackImageId = imageId;
}

async function attachImageBlob(blob: Blob, target: ImageTarget): Promise<void> {
  try {
    const compressed = await compressImage(blob);
    const imageId = await saveLocalImage(compressed);
    setImageIdForTarget(target, imageId);
    showToast('Đã gắn ảnh vào thẻ.');
    void processCardImages();
  } catch {
    showToast('Chưa gắn được ảnh này. Anh thử chọn ảnh khác nhé.');
  }
}

function renderImageSlot(target: ImageTarget): string {
  const imageId = imageIdForTarget(target);
  const src = cardImageSrc(imageId);
  const label = target.side === 'front' ? 'Ảnh mặt trước' : 'Ảnh mặt sau';
    return `
    <div class="image-slot" data-image-slot data-context="${target.context}" data-side="${target.side}"${target.index !== undefined ? ` data-index="${target.index}"` : ''} tabindex="0">
      <div class="image-slot-head">
        <span>${label}</span>
        ${imageId ? `<button type="button" class="btn danger small" data-action="image-remove" data-context="${target.context}" data-side="${target.side}"${target.index !== undefined ? ` data-index="${target.index}"` : ''}>✕ Bỏ ảnh</button>` : ''}
      </div>
      ${src ? `<img class="card-thumb" src="${src}" alt="${label}" loading="lazy" />` : imageId ? '<p class="hint">Ảnh đang được tải — sẽ tự đồng bộ lên Firestore khi có mạng và đã đăng nhập.</p>' : ''}
      <div class="row wrap">
        <button type="button" class="btn small" data-action="image-choose" data-context="${target.context}" data-side="${target.side}"${target.index !== undefined ? ` data-index="${target.index}"` : ''}>Chọn ảnh</button>
        <button type="button" class="btn ghost small" data-action="image-paste" data-context="${target.context}" data-side="${target.side}"${target.index !== undefined ? ` data-index="${target.index}"` : ''}>Dán ảnh</button>
      </div>
      <input type="file" accept="image/*" hidden id="${imageInputId(target)}" data-image-input data-context="${target.context}" data-side="${target.side}"${target.index !== undefined ? ` data-index="${target.index}"` : ''} />
    </div>
  `;
}

function targetFromDataset(el: HTMLElement): ImageTarget {
  return {
    context: el.dataset.context === 'preview' ? 'preview' : 'single',
    side: el.dataset.side === 'back' ? 'back' : 'front',
    index: el.dataset.index !== undefined ? Number(el.dataset.index) : undefined
  };
}

function activeTopics(): Topic[] {
  return data.topics.filter((topic) => !topic.deleted).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

function activeCards(): Card[] {
  return data.cards.filter((card) => !card.deleted);
}

function getTopic(topicId: string): Topic | undefined {
  return data.topics.find((topic) => topic.id === topicId && !topic.deleted);
}

function dueCards(now = new Date()): Card[] {
  return activeCards()
    .filter((card) => !card.draft && new Date(card.dueAt).getTime() <= now.getTime())
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
}

function upcomingCards(days = 7): Card[] {
  const now = new Date();
  const limit = new Date(now.getTime() + days * 86400000);
  return activeCards()
    .filter((card) => !card.draft && new Date(card.dueAt) > now && new Date(card.dueAt) <= limit)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
}

function completedToday(): string[] {
  const today = localDateKey(new Date());
  const ids = new Set<string>();
  for (const event of data.reviewEvents) {
    if (event.final && localDateKey(event.reviewedAt) === today) ids.add(event.cardId);
  }
  return [...ids];
}

function qualifiedDates(): Set<string> {
  const finalsByDate = new Map<string, Set<string>>();
  for (const event of data.reviewEvents) {
    if (!event.final) continue;
    const key = localDateKey(event.reviewedAt);
    if (!finalsByDate.has(key)) finalsByDate.set(key, new Set());
    finalsByDate.get(key)?.add(event.cardId);
  }
  const writeBackDates = new Set(data.writeBacks.filter((item) => !item.deleted).map((item) => localDateKey(item.createdAt)));
  const qualified = new Set<string>();
  const dates = new Set([...finalsByDate.keys(), ...writeBackDates]);
  for (const date of dates) {
    const count = finalsByDate.get(date)?.size ?? 0;
    if (count >= 5 || (count === 0 && writeBackDates.has(date))) qualified.add(date);
  }
  return qualified;
}

function streakInfo(): { current: number; longest: number; todayDone: boolean } {
  const qualified = qualifiedDates();
  const dates = [...qualified].sort();
  let longest = 0;
  let run = 0;
  let previous: Date | null = null;
  for (const key of dates) {
    const currentDate = new Date(`${key}T00:00:00`);
    if (previous && Math.round((currentDate.getTime() - previous.getTime()) / 86400000) === 1) run += 1;
    else run = 1;
    longest = Math.max(longest, run);
    previous = currentDate;
  }

  let current = 0;
  const cursor = new Date();
  if (!qualified.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (qualified.has(localDateKey(cursor))) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { current, longest, todayDone: qualified.has(localDateKey(new Date())) };
}

const MABEL_MILESTONES = [3, 7, 14, 30, 60, 90];

function mabelState(): { title: string; mood: string; quote: string; sticker: string; image: string; label: string } {
  const streak = streakInfo();
  const due = dueCards().length;
  const hour = new Date().getHours();
  const daySeed = Number(localDateKey(new Date()).replaceAll('-', ''));
  const goal = data.settings.streakGoalDays;
  const quotes = {
    happy: ['Fufu, hôm nay anh giữ streak rất đẹp.', 'Một ngày học chắc tay rồi đó anh.', 'Mabel ghi nhận: não bộ vừa mạnh lên một chút.'],
    sad: ['Mabel hơi buồn, hàng ôn hôm nay vẫn đang chờ anh.', 'Đừng để streak ngủ quên nhé anh.', 'Chỉ cần bắt đầu vài thẻ thôi, Mabel chờ.'],
    cheer: ['Bắt đầu nhẹ nhàng thôi anh, thẻ đầu tiên sẽ mở đường.', 'Hôm nay mình học chắc, không học vội.', 'Gọi lại kiến thức nào anh.']
  };
  if (streak.todayDone && (MABEL_MILESTONES.includes(streak.current) || (goal > 0 && streak.current >= goal))) {
    return {
      title: 'Cột mốc streak mới!',
      mood: 'celebrate',
      sticker: '🏆',
      image: stickerPath(pickMilestoneSticker()),
      label: `Cột mốc ${streak.current} ngày`,
      quote: quotes.happy[daySeed % quotes.happy.length]
    };
  }
  if (streak.todayDone) {
    return {
      title: 'Đã hoàn thành hôm nay',
      mood: 'happy',
      sticker: '🌸',
      image: stickerPath(pickSticker('daOn')),
      label: `Streak ${streak.current} ngày`,
      quote: quotes.happy[daySeed % quotes.happy.length]
    };
  }
  if (due > 0 && hour >= 20) {
    return {
      title: 'Streak đang chờ anh',
      mood: 'sad',
      sticker: '🥺',
      image: stickerPath(pickSticker('chuaOn')),
      label: `${due} thẻ đang chờ`,
      quote: quotes.sad[daySeed % quotes.sad.length]
    };
  }
  return {
    title: due > 0 ? 'Sẵn sàng ôn tập' : 'Ngày nhẹ nhàng',
    mood: 'cheer',
    sticker: '✨',
    image: stickerPath(pickSticker('chuaOn')),
    label: due > 0 ? `${due} thẻ đến hạn` : 'Viết 1 Write-back nhé',
    quote: quotes.cheer[daySeed % quotes.cheer.length]
  };
}

function reminderStorageKey(kind: string): string {
  return `bu-recall:${kind}:${scope}`;
}

function minutesNow(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function updateAppBadge(): void {
  try {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    const count = dueCards().length;
    if (count > 0) void nav.setAppBadge?.(count);
    else void nav.clearAppBadge?.();
  } catch {
    // Badging API không có trên mọi trình duyệt; bỏ qua lặng lẽ.
  }
}

async function showAppNotification(title: string, body: string): Promise<boolean> {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready;
      if (registration?.showNotification) {
        await registration.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: 'bu-recall-reminder',
          data: { url: '/' }
        });
        return true;
      }
    }
    new Notification(title, { body, icon: '/icon.svg' });
    return true;
  } catch {
    return false;
  }
}

async function reportCurrentDueInfo(): Promise<void> {
  if (!pushConfig.serverUrl || !pushConfig.endpoint) return;
  const info = computeDueInfo(data.cards);
  const enabled = data.settings.dueNotifyEnabled !== false;
  const nextDueTime = info.nextDueAt ? new Date(info.nextDueAt).getTime() : null;
  const nextDueCount =
    nextDueTime === null
      ? 0
      : data.cards.filter(
          (card) => !card.deleted && !card.draft && new Date(card.dueAt).getTime() === nextDueTime
        ).length;
  await reportDueInfo(pushConfig, {
    dueCount: enabled ? info.dueCount : 0,
    nextDueAt: enabled ? info.nextDueAt : null,
    nextDueCount: enabled ? nextDueCount : 0,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
  });
}

async function maybeFireReminder(): Promise<void> {
  const todayKey = localDateKey(new Date());
  const due = dueCards().length;
  const shouldFire = shouldFireReminder({
    enabled: data.settings.reminderEnabled,
    nowMinutes: minutesNow(),
    reminderTime: data.settings.reminderTime,
    dueCount: due,
    todayDone: streakInfo().todayDone,
    lastFiredDateKey: localStorage.getItem(reminderStorageKey('last-reminder')),
    todayKey
  });
  if (!shouldFire) return;
  localStorage.setItem(reminderStorageKey('last-reminder'), todayKey);
  await showAppNotification('BU Recall nhắc ôn', `Có ${due} thẻ đang chờ ôn. Ôn vài thẻ để giữ streak hôm nay nhé anh.`);
}

async function handleRequestNotificationPermission(): Promise<void> {
  if (!('Notification' in window)) {
    showToast('Thiết bị này không hỗ trợ thông báo web.');
    return;
  }
  try {
    const result = await Notification.requestPermission();
    showToast(result === 'granted' ? 'Đã bật quyền thông báo.' : 'Quyền thông báo chưa được cấp.');
  } catch {
    showToast('Chưa cấp được quyền. Anh mở app từ icon Màn hình chính rồi thử lại nhé.');
  }
  render();
}

async function handleTestNotification(): Promise<void> {
  const ok = await showAppNotification('BU Recall', 'Thông báo thử: app nhắc ôn đã sẵn sàng.');
  showToast(
    ok
      ? 'Đã gửi thông báo thử.'
      : 'Chưa gửi được. Anh kiểm tra quyền thông báo và nhớ mở app từ icon Màn hình chính.'
  );
}

function isStandaloneApp(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

function notificationStatusText(): string {
  if (!('Notification' in window)) return 'Trình duyệt này không hỗ trợ thông báo web';
  if (Notification.permission === 'granted') return 'Đã cho phép';
  if (Notification.permission === 'denied') return 'Đã bị chặn — vào Cài đặt của iPhone, mục Thông báo, để bật lại';
  return 'Chưa cấp quyền';
}

function renderReminderBanner(): string {
  const todayKey = localDateKey(new Date());
  const dismissed = localStorage.getItem(reminderStorageKey('reminder-dismissed')) === todayKey;
  const show =
    !dismissed &&
    isReminderMoment({
      enabled: data.settings.reminderEnabled,
      nowMinutes: minutesNow(),
      reminderTime: data.settings.reminderTime,
      dueCount: dueCards().length,
      todayDone: streakInfo().todayDone,
      todayKey
    });
  if (!show) return '';
  const due = dueCards().length;
  return `
    <section class="card reminder-banner">
      <div>
        <h2>⏰ Tới giờ ôn rồi anh</h2>
        <p>Có ${due} thẻ đang chờ. Ôn xong hôm nay để giữ streak nhé.</p>
      </div>
      <div class="row wrap">
        <button class="btn primary" data-action="nav" data-tab="review">Ôn ngay</button>
        <button class="btn ghost" data-action="dismiss-reminder">Để sau</button>
      </div>
    </section>
  `;
}

function renderReminderSettingsCard(): string {
  return `
    <section class="card">
      <h2>Nhắc ôn tập</h2>
      <p class="hint">Tới giờ đã chọn, nếu còn thẻ đến hạn và hôm nay chưa học, app sẽ nhắc anh ôn. Trên iPhone, hãy mở app từ icon ngoài Màn hình chính để thông báo hiện được; số thẻ chờ ôn cũng hiện ngay trên icon app.</p>
      <label class="check-row"><input type="checkbox" data-change="reminder-enabled" ${data.settings.reminderEnabled ? 'checked' : ''} /> Bật nhắc ôn</label>
      <label>Giờ nhắc</label>
      <input type="time" data-change="reminder-time" value="${escapeHtml(data.settings.reminderTime)}" />
      <p>Quyền thông báo: <strong>${notificationStatusText()}</strong></p>
      ${isStandaloneApp() ? '' : '<p class="hint">Anh đang mở bằng tab trình duyệt. Thêm app vào Màn hình chính và mở từ icon thì iPhone mới cho bật thông báo.</p>'}
      <div class="row wrap">
        <button class="btn" data-action="request-notification-permission">Bật quyền thông báo</button>
        <button class="btn ghost" data-action="test-notification">Gửi thử thông báo</button>
      </div>
    </section>
  `;
}

function renderPushSettingsCard(): string {
  const subscribed = pushConfig.endpoint.length > 0;
  return `
    <section class="card">
      <h2>Thông báo đẩy (khi đóng app)</h2>
      <p class="hint">Phần này dùng máy chủ push Cloudflare miễn phí để iPhone nhận nhắc ôn kể cả khi app đã đóng hẳn. Hướng dẫn dựng máy chủ nằm trong file push-worker/README.md ở bản source. Private key chỉ để trên Cloudflare, không điền vào app.</p>
      <label>Worker URL</label>
      <input id="push-server-url" value="${escapeHtml(pushConfig.serverUrl)}" placeholder="https://bu-recall-push.xxx.workers.dev" />
      <label>VAPID Public Key</label>
      <input id="push-vapid-key" value="${escapeHtml(pushConfig.vapidPublicKey)}" placeholder="Public Key từ lệnh generate-vapid-keys" autocomplete="off" />
      <p>Trạng thái: <strong>${subscribed ? 'Đã đăng ký nhận push trên thiết bị này' : 'Chưa đăng ký push'}</strong></p>
      <label class="check-row"><input type="checkbox" data-change="due-notify-enabled" ${data.settings.dueNotifyEnabled !== false ? 'checked' : ''} /> Nhắc thêm khi có thẻ đến hạn</label>
      <p class="hint">Tuỳ chọn này chỉ có tác dụng khi thiết bị đã đăng ký nhận push. Khi bật, app sẽ báo cho máy chủ biết số thẻ đến hạn và mốc đến hạn tiếp theo để máy chủ nhắc thêm ngoài giờ cố định.</p>
      <div class="row wrap">
        <button class="btn" data-action="save-push-config">Lưu cấu hình push</button>
        ${subscribed ? '<button class="btn ghost" data-action="unsubscribe-push">Huỷ đăng ký push</button>' : '<button class="btn primary" data-action="subscribe-push">Đăng ký nhận push</button>'}
        <button class="btn ghost" data-action="test-push" ${subscribed ? '' : 'disabled'}>Gửi push thử</button>
      </div>
      ${pushMessage ? `<p class="hint">${escapeHtml(pushMessage)}</p>` : ''}
    </section>
  `;
}

function savePushConfigFromForm(): void {
  pushConfig = {
    ...pushConfig,
    serverUrl: document.querySelector<HTMLInputElement>('#push-server-url')?.value.trim() ?? pushConfig.serverUrl,
    vapidPublicKey: document.querySelector<HTMLInputElement>('#push-vapid-key')?.value.trim() ?? pushConfig.vapidPublicKey
  };
  savePushConfig(pushConfig);
  pushMessage = 'Đã lưu cấu hình push trên thiết bị này.';
  showToast('Đã lưu cấu hình push.');
}

async function handleSubscribePush(): Promise<void> {
  savePushConfigFromForm();
  pushMessage = 'Đang đăng ký nhận push…';
  render();
  try {
    pushConfig = await subscribeToPush(pushConfig, data.settings.reminderTime);
    await reportCurrentDueInfo();
    pushMessage = 'Đăng ký push thành công. Từ giờ tới giờ nhắc, app đóng hẳn vẫn nhận được thông báo.';
    showToast('Đã đăng ký nhận push.');
    return;
  } catch (error) {
    pushMessage = error instanceof Error ? error.message : 'Chưa đăng ký push được.';
    render();
  }
}

async function handleUnsubscribePush(): Promise<void> {
  try {
    pushConfig = await unsubscribeFromPush(pushConfig);
    pushMessage = 'Đã huỷ đăng ký push trên thiết bị này.';
    showToast('Đã huỷ đăng ký push.');
    return;
  } catch {
    pushMessage = 'Chưa huỷ được đăng ký push.';
    render();
  }
}

async function handleSendTestPush(): Promise<void> {
  pushMessage = 'Đang gửi push thử…';
  render();
  try {
    await sendTestPush(pushConfig);
    pushMessage = 'Đã gửi push thử. Anh khóa màn hình điện thoại để thấy thông báo hiện lên.';
    render();
  } catch (error) {
    pushMessage = error instanceof Error ? error.message : 'Chưa gửi được push thử.';
    render();
  }
}

function render(): void {
  if (!root) return;
  const streak = streakInfo();
  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div>
          <div class="brand">BU Recall</div>
          <div class="subtitle">Flashcard · Active Recall · Write-back</div>
        </div>
        <div class="top-actions">
          <span class="pill">🔥 ${streak.current} ngày</span>
          <span class="pill sync-${syncStatus}">${syncLabel()}</span>
          ${renderAccount()}
        </div>
      </header>
      <aside class="sidebar">
        <div class="brand-side">BU Recall</div>
        ${NAV_ITEMS.map((item) => navButton(item.id, item.icon, item.label)).join('')}
      </aside>
      <main class="main">
        ${toast ? `<div class="toast">${escapeHtml(toast)}</div>` : ''}
        ${renderView()}
      </main>
      <nav class="bottom-nav">
        ${NAV_ITEMS.map((item) => navButton(item.id, item.icon, item.label)).join('')}
      </nav>
      ${renderSessionOverlay()}
      ${renderSummaryOverlay()}
      ${renderWriteBackOverlay()}
      ${renderConfirmDelete()}
    </div>
  `;
  updateAppBadge();
  void maybeFireReminder();
}

function navButton(id: TabId, icon: string, label: string): string {
  return `<button class="nav-btn ${activeTab === id ? 'active' : ''}" data-action="nav" data-tab="${id}"><span>${icon}</span><small>${label}</small></button>`;
}

function syncLabel(): string {
  if (!currentUser) return 'Chưa đăng nhập';
  if (syncStatus === 'synced') return 'Đã đồng bộ';
  if (syncStatus === 'syncing') return 'Đang đồng bộ';
  if (syncStatus === 'offline') return 'Ngoại tuyến · chờ gửi';
  if (syncStatus === 'error') return 'Lỗi đồng bộ';
  return 'Local';
}

function renderAccount(): string {
  if (!currentUser) {
    return `<button class="btn primary small" data-action="sign-in">Đăng nhập Google</button>`;
  }
  const name = currentUser.displayName ?? currentUser.email ?? 'Tài khoản Google';
  return `
    <span class="account-pill" title="${escapeHtml(currentUser.email ?? '')}">${escapeHtml(clampText(name, 24))}</span>
    <button class="btn ghost small" data-action="sign-out">Thoát</button>
  `;
}

function renderView(): string {
  switch (activeTab) {
    case 'recall':
      return renderRecall();
    case 'flashcards':
      return renderFlashcards();
    case 'review':
      return renderReview();
    case 'timeline':
      return renderTimeline();
    case 'insights':
      return renderInsights();
    case 'settings':
      return renderSettings();
  }
}

function sectionTitle(title: string, description: string): string {
  return `<div class="section-head"><h1>${title}</h1><p>${description}</p></div>`;
}

function renderReviewAlert(): string {
  const due = dueCards();
  if (!due.length) {
    return `
      <section class="card review-done-note">
        <span>✅</span>
        <p><strong>Không còn thẻ chờ ôn.</strong> Hôm nay anh đã ôn xong ${completedToday().length} thẻ — nghỉ ngơi thôi anh.</p>
      </section>
    `;
  }
  const buckets = splitDueCards(due);
  const topicCount = new Set(due.map((card) => card.topicId)).size;
  return `
    <section class="card review-alert ${buckets.overdue.length ? 'has-overdue' : ''}">
      <div>
        <div class="review-alert-title">⏰ Cần ôn tập ngay</div>
        <p>Có <strong>${due.length} thẻ</strong> cần ôn thuộc <strong>${topicCount} chủ đề</strong>${buckets.overdue.length ? `, trong đó <strong class="danger-text">${buckets.overdue.length} thẻ đã quá hạn</strong>` : ''}.</p>
      </div>
      <button class="btn primary review-cta" data-action="nav" data-tab="review">Ôn ngay →</button>
    </section>
  `;
}

function renderRecall(): string {
  const topics = activeTopics();
  const recent = [...activeCards()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  return `
    ${sectionTitle('Recall', 'Tạo nội dung nhanh, gắn Chủ đề và tag, rồi đưa thẻ vào lịch ôn.')}
    ${renderReminderBanner()}
    ${renderReviewAlert()}
    <div class="grid two">
      <section class="card">
        <h2>Chủ đề</h2>
        <label>Tên chủ đề mới</label>
        <div class="row">
          <input id="new-topic-name" placeholder="Ví dụ: Flutter" value="${escapeHtml(newTopicNameCache)}" />
          <button class="btn primary" data-action="create-topic">Tạo</button>
        </div>
        <div class="topic-chips">
          ${topics.length ? topics.map((topic) => `<span class="chip" style="--chip:${topic.color}">${escapeHtml(topic.name)}</span>`).join('') : '<p class="muted">Chưa có chủ đề nào.</p>'}
        </div>
      </section>
      <section class="card mascot-card">${renderMabel()}</section>
    </div>

    <section class="card">
      <div class="row between wrap">
        <h2>${editingCardId ? 'Sửa flashcard' : 'Tạo flashcard'}</h2>
        <div class="segmented">
          <button class="${createMode === 'bulk' ? 'active' : ''}" data-action="set-create-mode" data-mode="bulk">Nhiều dòng</button>
          <button class="${createMode === 'single' ? 'active' : ''}" data-action="set-create-mode" data-mode="single">Từng thẻ</button>
        </div>
      </div>
      <div class="grid two compact">
        <div>
          <label>Chủ đề</label>
          <select id="card-topic" data-change="create-topic">
            ${topics.map((topic) => `<option value="${topic.id}" ${currentFormTopicId() === topic.id ? 'selected' : ''}>${escapeHtml(topic.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label>Tag chung</label>
          <input id="card-tags" placeholder="flutter, widget, ôn thi" value="${escapeHtml(currentFormTags())}" />
        </div>
      </div>
      ${createMode === 'single' ? renderSingleForm() : renderBulkForm()}
    </section>

    <section class="card">
      <h2>Nội dung gần đây</h2>
      ${recent.length ? `<div class="list">${recent.map((card) => cardRow(card, true)).join('')}</div>` : '<p class="muted">Chưa có thẻ nào. Tạo vài thẻ đầu tiên ở trên nhé anh.</p>'}
    </section>
  `;
}

function editingCard(): Card | undefined {
  return editingCardId ? data.cards.find((card) => card.id === editingCardId) : undefined;
}

function currentFormTopicId(): string {
  const topics = activeTopics();
  const resolved = editingCardId
    ? resolveTopicSelection(editTopicId, topics, editingCard()?.topicId ?? '')
    : resolveTopicSelection(createTopicId, topics);

  // Chuẩn hoá state để các lần render sau không quay về chủ đề đã bị xóa.
  if (resolved) {
    if (editingCardId) editTopicId = resolved;
    else createTopicId = resolved;
  }
  return resolved;
}

function currentFormTags(): string {
  return editingCardId ? editTagsCache : createTagsCache;
}

function syncCreateFormFromDom(): void {
  const topicSelect = document.querySelector<HTMLSelectElement>('#card-topic');
  if (topicSelect) {
    if (editingCardId) editTopicId = topicSelect.value;
    else createTopicId = topicSelect.value;
  }

  const topicName = document.querySelector<HTMLInputElement>('#new-topic-name');
  if (topicName) newTopicNameCache = topicName.value;

  const tags = document.querySelector<HTMLInputElement>('#card-tags');
  if (tags) {
    if (editingCardId) editTagsCache = tags.value;
    else createTagsCache = tags.value;
  }

  const front = document.querySelector<HTMLTextAreaElement>('#single-front');
  if (front) {
    if (editingCardId) editSingleFrontCache = front.value;
    else createSingleFrontCache = front.value;
  }

  const back = document.querySelector<HTMLTextAreaElement>('#single-back');
  if (back) {
    if (editingCardId) editSingleBackCache = back.value;
    else createSingleBackCache = back.value;
  }

  const bulkText = document.querySelector<HTMLTextAreaElement>('#bulk-text');
  if (bulkText) bulkTextCache = bulkText.value;
}

function clearEditDraft(): void {
  // Hủy sửa sau khi đã gắn ảnh mới chưa lưu: dọn blob chờ để khỏi mồ côi.
  if (editingCardId) {
    const card = data.cards.find((item) => item.id === editingCardId);
    if (editFrontImageId && card?.frontImageId !== editFrontImageId) deleteCardImage(editFrontImageId);
    if (editBackImageId && card?.backImageId !== editBackImageId) deleteCardImage(editBackImageId);
  }
  editingCardId = null;
  editTopicId = '';
  editTagsCache = '';
  editSingleFrontCache = '';
  editSingleBackCache = '';
  editFrontImageId = null;
  editBackImageId = null;
}

function renderSingleForm(): string {
  const front = editingCardId ? editSingleFrontCache : createSingleFrontCache;
  const back = editingCardId ? editSingleBackCache : createSingleBackCache;
  return `
    <div class="grid two compact">
      <div><label>Mặt trước</label><textarea id="single-front" rows="4" placeholder="Câu hỏi / thuật ngữ">${escapeHtml(front)}</textarea>${renderImageSlot({ context: 'single', side: 'front' })}</div>
      <div><label>Mặt sau</label><textarea id="single-back" rows="4" placeholder="Đáp án / ý chính">${escapeHtml(back)}</textarea>${renderImageSlot({ context: 'single', side: 'back' })}</div>
    </div>
    <div class="row wrap">
      <button class="btn primary" data-action="create-single-card">${editingCardId ? 'Lưu thay đổi' : 'Tạo flashcard'}</button>
      ${editingCardId ? '<button class="btn ghost" data-action="cancel-edit">Hủy sửa</button>' : ''}
    </div>
  `;
}

function renderBulkForm(): string {
  const preview = parsedPreview;
  return `
    <label>Dán nội dung nhiều dòng</label>
    <textarea id="bulk-text" rows="9" placeholder="Mỗi dòng một thẻ theo mẫu: Mặt trước | Mặt sau #tag1 #tag2">${escapeHtml(bulkTextCache)}</textarea>
    <p class="hint">Gợi ý cấu trúc: <code>Mặt trước | Mặt sau #flutter #widget</code>. Dán từ Word vào cũng được, app sẽ tách theo từng dòng và cho xem trước.</p>
    <div class="row wrap">
      <button class="btn" data-action="parse-bulk">Xem trước tách thẻ</button>
      <button class="btn primary" data-action="save-bulk" ${preview?.cards.length ? '' : 'disabled'}>Lưu ${preview?.cards.length ?? 0} thẻ hợp lệ</button>
    </div>
    ${preview ? renderBulkPreview() : ''}
  `;
}

function renderBulkPreview(): string {
  if (!parsedPreview) return '';
  const issues = parsedPreview.issues;
  return `
    <div class="preview-box">
      <h3>Xem trước</h3>
      ${parsedPreview.cards.length ? parsedPreview.cards.map((card, index) => `
        <div class="preview-row">
          <strong>${escapeHtml(card.front)}</strong>
          <span>${escapeHtml(card.back || 'Bản nháp: chưa có mặt sau')}</span>
          <small>${card.tags.map((tag) => `#${escapeHtml(tag)}`).join(' ')}</small>
          <div class="grid two compact">
            ${renderImageSlot({ context: 'preview', side: 'front', index })}
            ${renderImageSlot({ context: 'preview', side: 'back', index })}
          </div>
        </div>`).join('') : '<p class="muted">Chưa có dòng hợp lệ.</p>'}
      ${issues.length ? `<div class="issues"><strong>Dòng cần sửa:</strong>${issues.map((issue) => `<p>Dòng ${issue.line}: ${escapeHtml(issue.reason)}</p>`).join('')}</div>` : ''}
    </div>
  `;
}

function renderMabel(): string {
  const state = mabelState();
  const streak = streakInfo();
  const goal = data.settings.streakGoalDays;
  return `
    <div class="mabel ${state.mood}">
      <div class="mabel-side">
        <div class="mabel-avatar mood-${state.mood}"><img src="${state.image}" alt="Mabel chibi" loading="lazy" /></div>
        <span class="mabel-label">${state.sticker} ${escapeHtml(state.label)}</span>
      </div>
      <div>
        <h2>Mabel · ${escapeHtml(state.title)}</h2>
        <p>${escapeHtml(state.quote)}</p>
        <p class="muted">Streak hiện tại: <strong>${streak.current}</strong> ngày · Dài nhất: ${streak.longest}${goal ? ` · Mục tiêu: ${goal} ngày` : ''}</p>
      </div>
    </div>
  `;
}

const STREAK_STICKERS: Array<{ days: number; emoji: string; name: string }> = [
  { days: 1, emoji: '🌸', name: 'Khởi động' },
  { days: 3, emoji: '🔥', name: 'Ba ngày lửa' },
  { days: 7, emoji: '⭐', name: 'Tuần lễ vàng' },
  { days: 14, emoji: '💎', name: 'Hai tuần bền bỉ' },
  { days: 30, emoji: '👑', name: 'Một tháng vững vàng' },
  { days: 60, emoji: '🏆', name: 'Sáu mươi ngày đỉnh cao' },
  { days: 90, emoji: '🌙', name: 'Chín mươi ngày huyền thoại' }
];

function renderStickerCollection(): string {
  const streak = streakInfo();
  const finalEvents = data.reviewEvents.filter((event) => event.final).length;
  const writeBackCount = data.writeBacks.filter((item) => !item.deleted).length;
  const specials = [
    { unlocked: writeBackCount >= 1, emoji: '✍️', name: 'Write-back đầu tiên', hint: 'Viết 1 bài Write-back' },
    { unlocked: finalEvents >= 100, emoji: '📚', name: '100 lượt ôn', hint: 'Hoàn thành 100 lượt ôn' }
  ];
  const item = (emoji: string, name: string, unlocked: boolean, hint: string): string => `
    <div class="sticker-item ${unlocked ? '' : 'locked'}">
      <span>${emoji}</span>
      <strong>${escapeHtml(name)}</strong>
      <small>${unlocked ? 'Đã mở khoá' : escapeHtml(hint)}</small>
    </div>`;
  return `
    <section class="card">
      <h2>Bộ sưu tập sticker streak</h2>
      <div class="sticker-grid">
        ${STREAK_STICKERS.map((sticker) =>
          item(sticker.emoji, sticker.name, streak.longest >= sticker.days, `Streak ${sticker.days} ngày`)
        ).join('')}
        ${specials.map((special) => item(special.emoji, special.name, special.unlocked, special.hint)).join('')}
      </div>
    </section>
    <section class="card">
      <h2>Kho sticker Mabel</h2>
      <p class="muted">${STICKERS.length} sticker xoay theo trạng thái streak và khung giờ trong ngày.</p>
      <div class="sticker-gallery">
        ${STICKERS.map((sticker) => `
          <figure class="sticker-cell">
            <img src="${stickerPath(sticker)}" alt="Sticker Mabel: ${escapeHtml(sticker.name)}" loading="lazy" />
            <figcaption>${escapeHtml(sticker.name)}</figcaption>
          </figure>`).join('')}
      </div>
    </section>
  `;
}

function cardRow(card: Card, compact = false): string {
  const topic = getTopic(card.topicId);
  return `
    <article class="card-row">
      <div>
        <strong>${escapeHtml(clampText(card.front, compact ? 90 : 130))}</strong>
        <p>${escapeHtml(clampText(card.back || 'Chưa có mặt sau', compact ? 100 : 150))}</p>
        <small>${escapeHtml(topic?.name ?? 'Chưa có chủ đề')} · ${stageLabel(card.stage)} · ${card.draft ? 'Nháp' : formatDue(card.dueAt)}${card.tags.length ? ` · ${card.tags.map((tag) => `#${escapeHtml(tag)}`).join(' ')}` : ''}${card.frontImageId || card.backImageId ? ' · 📷 có ảnh' : ''}</small>
      </div>
      <div class="row-actions">
        <button class="btn ghost small" data-action="edit-card" data-card-id="${card.id}">Sửa</button>
        <button class="btn danger small" data-action="delete-card" data-card-id="${card.id}">Xóa</button>
      </div>
    </article>
  `;
}

function renderFlashcards(): string {
  const topics = activeTopics();
  const cards = activeCards().filter((card) => libraryTopicId === 'all' || card.topicId === libraryTopicId);
  return `
    ${sectionTitle('Flashcard', 'Thư viện chủ đề và thẻ. Anh có thể học chủ động theo từng chủ đề bất cứ lúc nào.')}
    <section class="card">
      <div class="row between wrap">
        <h2>Chủ đề</h2>
        <select data-change="library-topic">
          <option value="all" ${libraryTopicId === 'all' ? 'selected' : ''}>Tất cả chủ đề</option>
          ${topics.map((topic) => `<option value="${topic.id}" ${libraryTopicId === topic.id ? 'selected' : ''}>${escapeHtml(topic.name)}</option>`).join('')}
        </select>
      </div>
      <div class="topic-grid">
        ${topics.map((topic) => {
          const topicCards = activeCards().filter((card) => card.topicId === topic.id);
          const due = topicCards.filter((card) => !card.draft && new Date(card.dueAt) <= new Date()).length;
          return `
            <article class="topic-card">
              <span class="dot" style="background:${topic.color}"></span>
              <h3>${escapeHtml(topic.name)}</h3>
              <p>${topicCards.length} thẻ · ${due} đến hạn</p>
              <div class="row wrap">
                <button class="btn primary small" data-action="start-topic-session" data-topic-id="${topic.id}">Học chủ đề</button>
                <button class="btn ghost small" data-action="open-writeback" data-topic-id="${topic.id}">Write-back</button>
                <button class="btn danger small" data-action="delete-topic" data-topic-id="${topic.id}">Xóa</button>
              </div>
            </article>`;
        }).join('') || '<p class="muted">Chưa có chủ đề nào.</p>'}
      </div>
    </section>
    <section class="card">
      <h2>Danh sách thẻ</h2>
      ${cards.length ? `<div class="list">${cards.map((card) => cardRow(card)).join('')}</div>` : '<p class="muted">Chưa có thẻ trong phạm vi này.</p>'}
    </section>
  `;
}

interface DueBuckets {
  overdue: Card[];
  today: Card[];
  reinforcement: Card[];
}

function splitDueCards(cards: Card[]): DueBuckets {
  const start = startOfToday().getTime();
  const overdue: Card[] = [];
  const today: Card[] = [];
  const reinforcement: Card[] = [];
  for (const card of cards) {
    if (card.scheduleState === 'reinforcement') reinforcement.push(card);
    else if (new Date(card.dueAt).getTime() < start) overdue.push(card);
    else today.push(card);
  }
  return { overdue, today, reinforcement };
}

interface ReviewTopicGroup {
  topic: Topic;
  cards: Card[];
  counts: DueBuckets;
}

function reviewTopicGroups(cards: Card[]): ReviewTopicGroup[] {
  return groupCardsByTopic(cards)
    .map(({ topic, cards: items }) => ({ topic, cards: items, counts: splitDueCards(items) }))
    .sort(
      (a, b) =>
        b.counts.overdue.length - a.counts.overdue.length ||
        b.counts.today.length - a.counts.today.length ||
        b.counts.reinforcement.length - a.counts.reinforcement.length ||
        new Date(a.cards[0].dueAt).getTime() - new Date(b.cards[0].dueAt).getTime()
    );
}

function dueBadge(kind: 'danger' | 'today' | 'accent', label: string, count: number): string {
  return `<span class="due-badge ${kind}">${label}: <strong>${count}</strong></span>`;
}

function renderReviewHero(total: number, buckets: DueBuckets, topicCount: number, doneToday: number): string {
  if (total === 0) {
    return `
      <section class="card review-hero done">
        <span class="hero-emoji">🎉</span>
        <div>
          <div class="hero-title">Đã xong hết!</div>
          <p>Hiện không có thẻ nào cần ôn. Hôm nay anh đã ôn xong ${doneToday} thẻ — khi thẻ tới hạn sẽ tự xuất hiện ở đây theo từng chủ đề.</p>
        </div>
      </section>
    `;
  }
  return `
    <section class="card review-hero ${buckets.overdue.length ? 'has-overdue' : ''}">
      <div class="hero-top">
        <div>
          <div class="hero-count">${total}</div>
          <div class="hero-title">thẻ cần ôn ngay bây giờ</div>
          <p class="hero-sub">Thuộc ${topicCount} chủ đề · Đã ôn xong hôm nay: ${doneToday} thẻ</p>
        </div>
        <span class="hero-emoji">${buckets.overdue.length ? '🚨' : '⏰'}</span>
      </div>
      <div class="hero-chips">
        ${dueBadge('danger', '⏰ Quá hạn', buckets.overdue.length)}
        ${dueBadge('today', '📅 Đến hạn hôm nay', buckets.today.length)}
        ${dueBadge('accent', '🔁 Kiểm tra 30 phút', buckets.reinforcement.length)}
      </div>
    </section>
  `;
}

function renderReview(): string {
  const due = dueCards();
  const upcoming = upcomingCards(7).slice(0, 12);
  const buckets = splitDueCards(due);
  const groups = reviewTopicGroups(due);
  const today = completedToday().length;
  return `
    ${sectionTitle('Trung tâm Ôn tập', 'Thẻ cần ôn được gom rõ theo từng Chủ đề bên dưới. “Tốt” chỉ đưa đúng thẻ đó quay lại sau 30 phút.')}
    ${renderReviewHero(due.length, buckets, groups.length, today)}
    <section class="card mascot-card">${renderMabel()}</section>
    ${groups.length ? `<h2 class="review-groups-title">Chủ đề cần ôn (${groups.length})</h2>` : ''}
    <div class="topic-groups">
      ${groups.length ? groups.map((group) => renderReviewTopicCard(group)).join('') : '<section class="card"><h2>Chưa có thẻ đến hạn</h2><p class="muted">Khi thẻ tới hạn 30 phút, 1 ngày, 3 ngày, 7 ngày hoặc 2 tuần, chúng sẽ tự xuất hiện ở đây theo Chủ đề.</p></section>'}
    </div>
    <section class="card">
      <h2>Sắp tới 7 ngày</h2>
      ${upcoming.length ? `<div class="list">${upcoming.map((card) => cardRow(card, true)).join('')}</div>` : '<p class="muted">Chưa có thẻ nào sắp đến hạn.</p>'}
    </section>
  `;
}

function renderReviewTopicCard(group: ReviewTopicGroup): string {
  const { topic, cards, counts } = group;
  const earliest = cards[0];
  return `
    <section class="card topic-review-card">
      <div class="row between wrap">
        <h2><span class="dot" style="background:${topic.color}"></span>${escapeHtml(topic.name)}</h2>
        <button class="btn primary review-cta" data-action="start-due-session" data-topic-id="${topic.id}">▶ Ôn ${cards.length} thẻ</button>
      </div>
      <div class="hero-chips topic-counts">
        ${counts.overdue.length ? dueBadge('danger', '⏰ Quá hạn', counts.overdue.length) : ''}
        ${counts.today.length ? dueBadge('today', '📅 Hôm nay', counts.today.length) : ''}
        ${counts.reinforcement.length ? dueBadge('accent', '🔁 30 phút', counts.reinforcement.length) : ''}
      </div>
      <p class="hint earliest">⏳ Thẻ chờ lâu nhất: ${escapeHtml(formatDue(earliest.dueAt))} · đến hạn ${escapeHtml(formatDateTime(earliest.dueAt))}</p>
      <div class="list">${cards.map((card) => cardRow(card, true)).join('')}</div>
    </section>
  `;
}

function metric(label: string, value: string): string {
  return `<div class="metric"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></div>`;
}

function groupCardsByTopic(cards: Card[]): Array<{ topic: Topic; cards: Card[] }> {
  const groups = new Map<string, Card[]>();
  for (const card of cards) {
    if (!groups.has(card.topicId)) groups.set(card.topicId, []);
    groups.get(card.topicId)?.push(card);
  }
  return [...groups.entries()]
    .map(([topicId, items]) => ({ topic: getTopic(topicId) ?? { id: topicId, name: 'Chủ đề đã xóa', color: '#64748b', createdAt: '', updatedAt: '' }, cards: items }))
    .sort((a, b) => a.topic.name.localeCompare(b.topic.name, 'vi'));
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function renderTimeline(): string {
  const items = buildTimelineItems();
  return `
    ${sectionTitle('Timeline', 'Dòng thời gian học tập: tạo thẻ, ôn tập, Write-back và streak.')}
    <section class="card">
      <div class="row between wrap">
        <h2>Hoạt động</h2>
        <select data-change="timeline-filter">
          ${['all', 'create', 'review', 'writeback', 'session'].map((value) => `<option value="${value}" ${timelineFilter === value ? 'selected' : ''}>${timelineFilterLabel(value)}</option>`).join('')}
        </select>
      </div>
      ${items.length ? `<div class="timeline">${items.map((item) => `
        <article class="timeline-item">
          <span>${item.icon}</span>
          <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.description)}</p><small>${formatDateTime(item.at)} · ${localDateKey(item.at)}</small></div>
        </article>`).join('')}</div>` : '<p class="muted">Chưa có hoạt động phù hợp.</p>'}
    </section>
  `;
}

function timelineFilterLabel(value: string): string {
  return { all: 'Tất cả', create: 'Tạo mới', review: 'Ôn tập', writeback: 'Write-back', session: 'Phiên học' }[value] ?? value;
}

function buildTimelineItems(): Array<{ type: string; icon: string; title: string; description: string; at: string }> {
  const items: Array<{ type: string; icon: string; title: string; description: string; at: string }> = [];
  for (const card of activeCards()) {
    items.push({ type: 'create', icon: '✍️', title: `Tạo thẻ: ${clampText(card.front, 80)}`, description: getTopic(card.topicId)?.name ?? '', at: card.createdAt });
  }
  for (const event of data.reviewEvents) {
    const card = data.cards.find((item) => item.id === event.cardId);
    items.push({
      type: 'review',
      icon: '⏰',
      title: `${ratingLabel(event.rating)}: ${clampText(card?.front ?? 'Flashcard', 80)}`,
      description: `Hẹn tiếp: ${formatDateTime(event.nextDueAt)}`,
      at: event.reviewedAt
    });
  }
  for (const session of data.sessions) {
    items.push({
      type: 'session',
      icon: '🗂️',
      title: `Phiên học: ${getTopic(session.topicId)?.name ?? 'Chủ đề'}`,
      description: `${session.completedCardIds.length}/${session.cardIds.length} thẻ hoàn thành`,
      at: session.endedAt ?? session.startedAt
    });
  }
  for (const item of data.writeBacks.filter((entry) => !entry.deleted)) {
    items.push({
      type: 'writeback',
      icon: '📝',
      title: 'Write-back',
      description: `${clampText(item.content, 110)}${item.aiGrade ? ` · AI: ${item.aiGrade.score}/100` : ''}`,
      at: item.createdAt
    });
  }
  return items
    .filter((item) => timelineFilter === 'all' || item.type === timelineFilter)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 80);
}

function ratingLabel(rating: Rating): string {
  return { again: 'Lần nữa', hard: 'Khó', good: 'Tốt', easy: 'Dễ' }[rating];
}

function renderInsights(): string {
  const days = insightsPeriod === 'day' ? 1 : insightsPeriod === 'week' ? 7 : insightsPeriod === 'month' ? 30 : 365;
  const since = Date.now() - days * 86400000;
  const events = data.reviewEvents.filter((event) => new Date(event.reviewedAt).getTime() >= since);
  const finals = events.filter((event) => event.final);
  const goodEasy = finals.filter((event) => event.rating === 'good' || event.rating === 'easy').length;
  const accuracy = finals.length ? Math.round((goodEasy / finals.length) * 100) : 0;
  const newCards = activeCards().filter((card) => new Date(card.createdAt).getTime() >= since).length;
  const writeBacks = data.writeBacks.filter((item) => !item.deleted && new Date(item.createdAt).getTime() >= since).length;
  const streak = streakInfo();
  const stageCounts = [0, 1, 2, 3].map((stage) => ({ stage, count: activeCards().filter((card) => card.stage === stage).length }));
  return `
    ${sectionTitle('Insights', 'Thống kê học tập theo ngày, tuần, tháng và năm.')}
    <section class="card mascot-card">${renderMabel()}</section>
    <section class="card">
      <div class="row between wrap">
        <h2>Tổng quan</h2>
        <select data-change="insights-period">
          ${(['day', 'week', 'month', 'year'] as const).map((period) => `<option value="${period}" ${insightsPeriod === period ? 'selected' : ''}>${period === 'day' ? 'Ngày' : period === 'week' ? 'Tuần' : period === 'month' ? 'Tháng' : 'Năm'}</option>`).join('')}
        </select>
      </div>
      <div class="metric-grid">
        ${metric('Lượt ôn hoàn thành', String(finals.length))}
        ${metric('Mức thuộc', `${accuracy}%`)}
        ${metric('Thẻ mới', String(newCards))}
        ${metric('Write-back', String(writeBacks))}
        ${metric('Streak hiện tại', `${streak.current} ngày`)}
        ${metric('Streak dài nhất', `${streak.longest} ngày`)}
      </div>
    </section>
    <div class="grid two">
      <section class="card">
        <h2>Phân bổ bậc ghi nhớ</h2>
        ${stageCounts.map(({ stage, count }) => `<div class="bar-row"><span>${stageLabel(stage)}</span><div class="bar"><i style="width:${barWidth(count)}%"></i></div><strong>${count}</strong></div>`).join('')}
      </section>
      <section class="card">
        <h2>Dự báo đến hạn</h2>
        ${forecastList()}
      </section>
    </div>
    ${renderStickerCollection()}
  `;
}

function barWidth(count: number): number {
  const max = Math.max(1, ...[0, 1, 2, 3].map((stage) => activeCards().filter((card) => card.stage === stage).length));
  return Math.round((count / max) * 100);
}

function forecastList(): string {
  const rows: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const date = new Date();
    date.setDate(date.getDate() + i);
    const key = localDateKey(date);
    const count = activeCards().filter((card) => !card.draft && localDateKey(card.dueAt) === key).length;
    rows.push(`<div class="forecast-row"><span>${i === 0 ? 'Hôm nay' : key}</span><strong>${count} thẻ</strong></div>`);
  }
  return rows.join('');
}

function renderSettings(): string {
  const goal = data.settings.streakGoalDays;
  return `
    ${sectionTitle('Cài đặt', 'Cấu hình chính của BU Recall: tài khoản, streak, theme, đồng bộ và dữ liệu.')}
    <div class="grid two">
      <section class="card">
        <h2>Tài khoản & đồng bộ</h2>
        ${currentUser ? `<p>Đang dùng: <strong>${escapeHtml(currentUser.email ?? currentUser.displayName ?? 'Google')}</strong></p>` : '<p class="muted">Chưa đăng nhập. App vẫn học local được; đăng nhập Google để đồng bộ iPhone và laptop.</p>'}
        <p>Trạng thái: <strong>${syncLabel()}</strong></p>
        <div class="row wrap">
          ${currentUser ? '<button class="btn" data-action="sync-now">Đồng bộ ngay</button><button class="btn ghost" data-action="sign-out">Đăng xuất</button>' : '<button class="btn primary" data-action="sign-in">Đăng nhập Google</button>'}
        </div>
        <p class="hint">Đồng bộ tự chạy khi app mở, khi có thao tác và khi mạng trở lại. Nếu app đã đóng hẳn trên iPhone, dữ liệu offline sẽ gửi ở lần mở app tiếp theo.</p>
      </section>
      <section class="card">
        <h2>Streak & theme</h2>
        <label>Mục tiêu streak</label>
        <select data-change="streak-goal">
          ${[7, 14, 30, 60, 90, 0].map((days) => `<option value="${days}" ${goal === days ? 'selected' : ''}>${days === 0 ? 'Duy trì mở' : `${days} ngày`}</option>`).join('')}
        </select>
        <label>Theme</label>
        <select data-change="theme">
          ${THEMES.map((theme) => `<option value="${theme.id}" ${data.settings.themeId === theme.id ? 'selected' : ''}>${theme.name}</option>`).join('')}
        </select>
        <p class="hint">Theme dùng design tokens. Thêm theme mới chỉ cần thêm một bộ màu trong cấu hình, không sửa từng màn hình.</p>
      </section>
    </div>
    <div class="grid two">
      <section class="card">
        <h2>Dữ liệu</h2>
        <div class="row wrap">
          <button class="btn" data-action="export-backup">Xuất backup JSON</button>
          <label class="file-btn">Nhập backup<input type="file" accept="application/json" data-change="import-backup" hidden /></label>
          <button class="btn danger" data-action="reset-local">Xóa dữ liệu local</button>
        </div>
        <p class="hint">Backup quan trọng nếu anh xóa dữ liệu trình duyệt trước khi dữ liệu offline kịp lên cloud.</p>
        <p class="hint">Lưu ý: file backup chỉ giữ mã ảnh (imageId); dữ liệu ảnh nằm trong Firestore của tài khoản đã đăng nhập, nên đăng nhập đúng tài khoản đó mới lấy lại được ảnh.</p>
      </section>
      <section class="card">
        <h2>Hỗ trợ sử dụng</h2>
        <ol class="help-list">
          <li>Tạo Chủ đề ở mục Recall.</li>
          <li>Dán nội dung theo mẫu <code>Mặt trước | Mặt sau #tag</code>.</li>
          <li>Vào Ôn tập để học các thẻ đến hạn theo từng Chủ đề.</li>
          <li>Sau phiên học, dùng Write-back để viết lại những gì nhớ được.</li>
        </ol>
        <p class="hint">AI chấm Write-back được cấu hình ở thẻ AI ngay bên dưới.</p>
      </section>
    </div>
    ${renderAiSettingsCard()}
    ${renderReminderSettingsCard()}
    ${renderPushSettingsCard()}
  `;
}

function renderAiSettingsCard(): string {
  const suggestions = AI_MODEL_SUGGESTIONS[aiSettings.provider];
  const keyHelp =
    aiSettings.provider === 'gemini'
      ? 'Lấy key miễn phí tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>.'
      : 'Tạo key tại platform.openai.com, mục API keys.';
  return `
    <section class="card">
      <h2>AI chấm Write-back</h2>
      <p class="hint">AI đối chiếu bài Write-back với đáp án các thẻ rồi chấm điểm, chỉ ra ý đúng, ý thiếu và ý sai. Khi chấm, nội dung thẻ và bài viết được gửi tới nhà cung cấp anh chọn. API key chỉ lưu trên thiết bị này — không đồng bộ, không nằm trong file backup.</p>
      <label class="check-row"><input type="checkbox" id="ai-enabled" ${aiSettings.enabled ? 'checked' : ''} /> Bật chấm bằng AI</label>
      <div class="grid two compact">
        <div>
          <label>Nhà cung cấp</label>
          <select id="ai-provider" data-change="ai-provider">
            <option value="gemini" ${aiSettings.provider === 'gemini' ? 'selected' : ''}>Google Gemini</option>
            <option value="openai" ${aiSettings.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
          </select>
        </div>
        <div>
          <label>Mức kiểm tra</label>
          <select id="ai-strictness">
            <option value="light" ${aiSettings.strictness === 'light' ? 'selected' : ''}>Nhẹ — khích lệ là chính</option>
            <option value="standard" ${aiSettings.strictness === 'standard' ? 'selected' : ''}>Tiêu chuẩn</option>
            <option value="strict" ${aiSettings.strictness === 'strict' ? 'selected' : ''}>Nghiêm — soi kỹ từng ý</option>
          </select>
        </div>
      </div>
      <label>Model</label>
      <input id="ai-model" list="ai-model-list" value="${escapeHtml(aiSettings.model)}" placeholder="Tên model" />
      <datalist id="ai-model-list">
        ${suggestions.map((model) => `<option value="${escapeHtml(model)}"></option>`).join('')}
      </datalist>
      <label>API key</label>
      <input id="ai-key" type="password" value="${escapeHtml(aiSettings.apiKey)}" placeholder="Dán API key vào đây" autocomplete="off" />
      <p class="hint">${keyHelp}</p>
      <label>Tiêu chí chấm riêng (không bắt buộc)</label>
      <textarea id="ai-custom" rows="3" placeholder="Ví dụ: Chỉ chấm ý chính, bỏ qua chính tả. Ý nào sai phải giải thích đúng lại ngắn gọn...">${escapeHtml(aiSettings.customInstruction)}</textarea>
      <div class="row wrap">
        ${AI_GRADE_PRESETS.map((preset) => `<button class="btn ghost small" data-action="set-ai-preset" data-preset="${preset.id}">${preset.label}</button>`).join('')}
      </div>
      <div class="row wrap">
        <button class="btn" data-action="test-ai-connection">Kiểm tra kết nối</button>
        <button class="btn primary" data-action="save-ai-settings">Lưu cài đặt AI</button>
      </div>
      ${aiTestMessage ? `<p class="hint">${escapeHtml(aiTestMessage)}</p>` : ''}
    </section>
  `;
}

function renderAiGradeSection(cards: Card[]): string {
  if (!aiSettings.enabled || !aiSettings.apiKey.trim()) {
    return `
      <div class="ai-box">
        <h3>AI chấm</h3>
        <p class="hint">Muốn AI chấm bài Write-back này, anh bật AI và thêm API key trong mục Cài đặt trước nhé.</p>
      </div>`;
  }
  const grade = writeBackDraft?.aiGrade;
  return `
    <div class="ai-box">
      <div class="row between wrap">
        <h3>AI chấm</h3>
        <span class="pill">${escapeHtml(aiSettings.model)}</span>
      </div>
      ${grade ? renderAiGradeResult(grade) : `<p class="hint">AI sẽ đối chiếu bài viết với đáp án của ${cards.length} thẻ trong phiên này.</p>`}
      <button class="btn primary" data-action="grade-writeback" ${aiGrading ? 'disabled' : ''}>${aiGrading ? 'Đang chấm…' : grade ? 'Chấm lại bằng AI' : 'Chấm bằng AI'}</button>
    </div>`;
}

function renderAiGradeResult(grade: AiGrade): string {
  const listBlock = (title: string, icon: string, items: string[]): string =>
    items.length
      ? `<div><p>${icon} <strong>${title}</strong></p><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
      : '';
  return `
    <div class="ai-result">
      <div class="ai-score"><strong>${grade.score}</strong><span>/100</span></div>
      ${grade.summary ? `<p>${escapeHtml(grade.summary)}</p>` : ''}
      <div class="ai-lists">
        ${listBlock('Ý đã nắm', '✅', grade.covered)}
        ${listBlock('Ý còn thiếu', '⚠️', grade.missing)}
        ${listBlock('Ý viết sai', '❌', grade.incorrect)}
      </div>
      ${grade.advice ? `<p>💡 ${escapeHtml(grade.advice)}</p>` : ''}
      <p class="hint">Chấm bởi ${escapeHtml(grade.model)} lúc ${formatDateTime(grade.gradedAt)}.</p>
    </div>`;
}

function renderConfirmDelete(): string {
  if (!pendingDelete) return '';
  const isCard = pendingDelete.kind === 'card';
  return `
    <div class="overlay">
      <section class="study-card small confirm-card">
        <h2>Bạn chắc chắn xóa chứ?</h2>
        <p>${isCard ? 'Thẻ này sẽ bị xóa khỏi danh sách học:' : 'Chủ đề này sẽ bị ẩn khỏi app. Các thẻ thuộc chủ đề vẫn còn trong dữ liệu và file backup:'}</p>
        <p><strong>${escapeHtml(clampText(pendingDelete.label, 90))}</strong></p>
        <label class="check-row"><input type="checkbox" id="delete-silence" /> Không nhắc lại trong phiên đăng nhập này</label>
        <div class="row wrap">
          <button class="btn ghost" data-action="cancel-delete">Hủy</button>
          <button class="btn danger" data-action="confirm-delete">Xóa</button>
        </div>
      </section>
    </div>
  `;
}

function renderSessionCardImage(imageId: string | null | undefined, alt: string): string {
  if (!imageId) return '';
  const src = cardImageSrc(imageId);
  if (!src) return '<p class="hint">📷 Ảnh đang được tải.</p>';
  return `<img class="card-image" src="${src}" alt="${alt}" loading="lazy" />`;
}

function renderSessionOverlay(): string {
  if (!activeSession) return '';
  const item = activeSession.queue[0];
  if (!item) return '';
  const card = data.cards.find((entry) => entry.id === item.cardId);
  if (!card) return '';
  const topic = getTopic(activeSession.topicId);
  const total = activeSession.initialCardIds.length;
  const done = activeSession.completed.length;
  return `
    <div class="overlay">
      <section class="study-card">
        <div class="row between wrap">
          <strong>${escapeHtml(topic?.name ?? 'Chủ đề')}</strong>
          <span class="pill">${done}/${total} hoàn thành · còn ${activeSession.queue.length}</span>
        </div>
        <div class="flashcard ${activeSession.flipped ? 'flipped' : ''}" data-action="flip-card">
          <small>${activeSession.flipped ? 'Mặt sau' : 'Mặt trước · chạm để lật'}</small>
          <h2>${escapeHtml(activeSession.flipped ? card.back || 'Chưa có mặt sau' : card.front)}</h2>
          ${renderSessionCardImage(activeSession.flipped ? card.backImageId : card.frontImageId, activeSession.flipped ? 'Ảnh mặt sau' : 'Ảnh mặt trước')}
          ${activeSession.flipped ? `<p>${card.tags.map((tag) => `#${escapeHtml(tag)}`).join(' ')}</p>` : '<p class="muted">Tự gọi lại đáp án trong đầu trước khi lật nhé anh.</p>'}
        </div>
        ${activeSession.flipped ? `
          <div class="rating-grid">
            ${(['again', 'hard', 'good', 'easy'] as Rating[]).map((rating) => `
              <button class="rating ${rating}" data-action="rate-card" data-rating="${rating}">
                <strong>${ratingLabel(rating)}</strong><small>${ratingConsequence(card, rating)}</small>
              </button>`).join('')}
          </div>` : '<button class="btn primary wide" data-action="flip-card">Lật thẻ</button>'}
        <button class="btn ghost wide" data-action="exit-session">Thoát phiên</button>
      </section>
    </div>
  `;
}

function renderSummaryOverlay(): string {
  if (!sessionSummary) return '';
  const topic = getTopic(sessionSummary.topicId);
  return `
    <div class="overlay">
      <section class="study-card small">
        <h2>Hoàn thành phiên ${escapeHtml(topic?.name ?? '')}</h2>
        <div class="metric-grid">
          ${metric('Hoàn thành', String(sessionSummary.completed.length))}
          ${metric('Lần nữa', String(sessionSummary.counts.again))}
          ${metric('Khó', String(sessionSummary.counts.hard))}
          ${metric('Tốt / Dễ', String(sessionSummary.counts.good + sessionSummary.counts.easy))}
        </div>
        <p class="muted">Giờ là lúc Write-back: viết lại những gì anh nhớ được trước khi xem lại đáp án.</p>
        <div class="row wrap">
          <button class="btn primary" data-action="open-writeback" data-topic-id="${sessionSummary.topicId}" data-session-id="${sessionSummary.sessionId}">Viết Write-back</button>
          <button class="btn ghost" data-action="close-summary">Để sau</button>
        </div>
      </section>
    </div>
  `;
}

function renderWriteBackOverlay(): string {
  if (!writeBackDraft) return '';
  const cards = writeBackCards(writeBackDraft);
  const topic = getTopic(writeBackDraft.topicId);
  return `
    <div class="overlay">
      <section class="study-card">
        <div class="row between wrap">
          <h2>Write-back ${topic ? `· ${escapeHtml(topic.name)}` : ''}</h2>
          <button class="btn ghost small" data-action="close-writeback">Đóng</button>
        </div>
        <p class="muted">Đáp án đang ẩn. Anh viết lại toàn bộ những gì nhớ được, rồi mới tự kiểm tra.</p>
        <div class="prompt-list">
          ${cards.map((card) => `<span>${escapeHtml(clampText(card.front, 90))}</span>`).join('') || '<span>Chưa có thẻ gợi nhớ.</span>'}
        </div>
        <label>Bài viết lại của anh</label>
        <textarea id="writeback-content" rows="8" placeholder="Viết từ trí nhớ, không nhìn đáp án...">${escapeHtml(writeBackDraft.content)}</textarea>
        ${writeBackDraft.showAnswers ? `<div class="answers"><h3>Đáp án để tự đối chiếu</h3>${cards.map((card) => `<p><strong>${escapeHtml(card.front)}</strong><br/>${escapeHtml(card.back)}</p>`).join('')}</div>` : ''}
        <div class="row wrap">
          <button class="btn" data-action="toggle-writeback-answers">${writeBackDraft.showAnswers ? 'Ẩn đáp án' : 'Tự kiểm tra'}</button>
          <button class="btn primary" data-action="save-writeback">Lưu Write-back</button>
        </div>
        ${renderAiGradeSection(cards)}
      </section>
    </div>
  `;
}

function writeBackCards(draft: WriteBackDraft): Card[] {
  if (draft.sessionId) {
    const session = data.sessions.find((item) => item.id === draft.sessionId);
    const ids = new Set(session?.completedCardIds ?? []);
    return activeCards().filter((card) => ids.has(card.id));
  }
  return activeCards().filter((card) => card.topicId === draft.topicId).slice(0, 12);
}

function createTopicFromForm(): void {
  syncCreateFormFromDom();
  const name = newTopicNameCache.trim();
  if (!name) {
    showToast('Anh nhập tên chủ đề trước nhé.');
    return;
  }
  const topic: Topic = {
    id: uid('topic'),
    name,
    color: TOPIC_COLORS[activeTopics().length % TOPIC_COLORS.length],
    description: '',
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  data.topics.push(topic);
  newTopicNameCache = '';
  if (!editingCardId) createTopicId = topic.id;
  syncItem('topics', topic);
  showToast(`Đã tạo chủ đề ${name}.`);
}

function selectedTopicId(): string {
  syncCreateFormFromDom();
  return currentFormTopicId();
}

function createSingleCard(): void {
  syncCreateFormFromDom();
  const topicId = currentFormTopicId();
  if (!topicId) {
    showToast('Anh tạo một Chủ đề trước nhé.');
    return;
  }
  const front = (editingCardId ? editSingleFrontCache : createSingleFrontCache).trim();
  const back = (editingCardId ? editSingleBackCache : createSingleBackCache).trim();
  const tags = parseTags(currentFormTags());
  if (!front) {
    showToast('Thẻ cần có Mặt trước.');
    return;
  }

  if (editingCardId) {
    const card = data.cards.find((item) => item.id === editingCardId);
    if (card) {
      card.topicId = topicId;
      card.front = front;
      card.back = back;
      card.tags = tags;
      card.draft = back.length === 0;
      // Ảnh bị gỡ/thay khi sửa: xoá hẳn document Firestore/cache local (best-effort).
      if (card.frontImageId !== editFrontImageId) deleteCardImage(card.frontImageId);
      if (card.backImageId !== editBackImageId) deleteCardImage(card.backImageId);
      card.frontImageId = editFrontImageId ?? undefined;
      card.backImageId = editBackImageId ?? undefined;
      card.updatedAt = nowIso();
      syncItem('cards', card);
      void processCardImages();
    }
    clearEditDraft();
    showToast('Đã lưu flashcard.');
    return;
  }

  const card = buildCard(topicId, front, back, tags);
  if (createFrontImageId) card.frontImageId = createFrontImageId;
  if (createBackImageId) card.backImageId = createBackImageId;
  createFrontImageId = null;
  createBackImageId = null;
  data.cards.push(card);
  createSingleFrontCache = '';
  createSingleBackCache = '';
  createTagsCache = '';
  syncItem('cards', card);
  void processCardImages();
  showToast('Đã tạo flashcard và đưa vào lịch ôn.');
}

function buildCard(topicId: string, front: string, back: string, tags: string[]): Card {
  const now = nowIso();
  return {
    id: uid('card'),
    topicId,
    front,
    back,
    tags,
    draft: back.trim().length === 0,
    stage: 0,
    dueAt: now,
    scheduleState: 'new',
    reps: 0,
    lapses: 0,
    createdAt: now,
    updatedAt: now
  };
}

function parseBulkFromForm(): void {
  syncCreateFormFromDom();
  const topicId = currentFormTopicId();
  if (!topicId) {
    showToast('Anh tạo một Chủ đề trước nhé.');
    return;
  }
  parsedPreview = parseBulkCards(bulkTextCache, parseTags(currentFormTags()));
  previewImages.clear();
  render();
}

function saveBulkCards(): void {
  syncCreateFormFromDom();
  const topicId = currentFormTopicId();
  if (!topicId || !parsedPreview?.cards.length) {
    showToast('Chưa có thẻ hợp lệ để lưu.');
    return;
  }
  const existingFronts = new Set(activeCards().filter((card) => card.topicId === topicId).map((card) => card.front.trim().toLowerCase()));
  let skipped = 0;
  let attachedAnyImage = false;
  parsedPreview.cards.forEach((parsed, index) => {
    if (existingFronts.has(parsed.front.trim().toLowerCase())) {
      const images = previewImages.get(index);
      if (images?.front) deleteCardImage(images.front);
      if (images?.back) deleteCardImage(images.back);
      skipped += 1;
      return;
    }
    const card = buildCard(topicId, parsed.front, parsed.back, parsed.tags);
    const images = previewImages.get(index);
    if (images?.front) card.frontImageId = images.front;
    if (images?.back) card.backImageId = images.back;
    if (images?.front || images?.back) attachedAnyImage = true;
    data.cards.push(card);
    syncItem('cards', card);
    existingFronts.add(parsed.front.trim().toLowerCase());
  });
  parsedPreview = null;
  previewImages.clear();
  bulkTextCache = '';
  if (!editingCardId) createTagsCache = '';
  if (attachedAnyImage) void processCardImages();
  showToast(skipped ? `Đã lưu thẻ mới, bỏ qua ${skipped} thẻ trùng.` : 'Đã lưu các flashcard mới.');
}

function startEditCard(cardId: string): void {
  const card = data.cards.find((item) => item.id === cardId);
  if (!card) return;
  syncCreateFormFromDom();
  editingCardId = cardId;
  editTopicId = card.topicId;
  editTagsCache = card.tags.join(', ');
  editSingleFrontCache = card.front;
  editSingleBackCache = card.back;
  editFrontImageId = card.frontImageId ?? null;
  editBackImageId = card.backImageId ?? null;
  if (createFrontImageId) deleteCardImage(createFrontImageId);
  if (createBackImageId) deleteCardImage(createBackImageId);
  createFrontImageId = null;
  createBackImageId = null;
  createMode = 'single';
  activeTab = 'recall';
  render();
}

function requestDelete(kind: 'card' | 'topic', id: string): void {
  if (!id) return;
  if (suppressDeleteConfirm) {
    performDelete(kind, id);
    return;
  }
  const label =
    kind === 'card'
      ? data.cards.find((card) => card.id === id)?.front ?? 'Flashcard'
      : data.topics.find((topic) => topic.id === id)?.name ?? 'Chủ đề';
  pendingDelete = { kind, id, label };
  render();
}

function performDelete(kind: 'card' | 'topic', id: string): void {
  if (kind === 'card') deleteCard(id);
  else deleteTopic(id);
}

async function handleGradeWriteBack(): Promise<void> {
  if (!writeBackDraft || aiGrading) return;
  const text =
    document.querySelector<HTMLTextAreaElement>('#writeback-content')?.value ?? writeBackDraft.content;
  if (!text.trim()) {
    showToast('Anh viết vài dòng từ trí nhớ trước khi chấm nhé.');
    return;
  }
  writeBackDraft.content = text;
  const cards = writeBackCards(writeBackDraft);
  aiGrading = true;
  render();
  try {
    const result = await gradeWriteBack(
      aiSettings,
      cards.map((card) => ({ front: card.front, back: card.back })),
      text
    );
    if (writeBackDraft) {
      writeBackDraft.aiGrade = {
        ...result,
        provider: aiSettings.provider,
        model: aiSettings.model,
        gradedAt: nowIso()
      };
    }
    aiGrading = false;
    showToast(`AI chấm xong: ${result.score}/100.`);
    return;
  } catch (error) {
    aiGrading = false;
    showToast(error instanceof Error ? error.message : 'Chấm AI chưa được, anh thử lại nhé.');
    return;
  }
}

function saveAiSettingsFromForm(): void {
  aiSettings = {
    enabled: document.querySelector<HTMLInputElement>('#ai-enabled')?.checked ?? aiSettings.enabled,
    provider: aiSettings.provider,
    model: document.querySelector<HTMLInputElement>('#ai-model')?.value.trim() || aiSettings.model,
    apiKey: document.querySelector<HTMLInputElement>('#ai-key')?.value.trim() ?? aiSettings.apiKey,
    strictness: (document.querySelector<HTMLSelectElement>('#ai-strictness')?.value as AiSettings['strictness']) ?? aiSettings.strictness,
    customInstruction: document.querySelector<HTMLTextAreaElement>('#ai-custom')?.value.trim() ?? aiSettings.customInstruction
  };
  saveAiSettings(aiSettings);
  aiTestMessage = 'Đã lưu cài đặt AI trên thiết bị này.';
  showToast('Đã lưu cài đặt AI.');
}

async function handleTestAiConnection(): Promise<void> {
  saveAiSettingsFromForm();
  aiTestMessage = 'Đang kiểm tra kết nối…';
  render();
  try {
    aiTestMessage = await testAiConnection(aiSettings);
  } catch (error) {
    aiTestMessage = error instanceof Error ? error.message : 'Chưa kết nối được AI.';
  }
  render();
}

function deleteCard(cardId: string): void {
  const card = data.cards.find((item) => item.id === cardId);
  if (!card) return;
  deleteCardImage(card.frontImageId);
  deleteCardImage(card.backImageId);
  card.frontImageId = undefined;
  card.backImageId = undefined;
  card.deleted = true;
  card.updatedAt = nowIso();
  syncItem('cards', card);
  showToast('Đã xóa thẻ khỏi danh sách đang dùng.');
}

function deleteTopic(topicId: string): void {
  const topic = data.topics.find((item) => item.id === topicId);
  if (!topic) return;
  topic.deleted = true;
  topic.updatedAt = nowIso();
  syncItem('topics', topic);
  showToast('Đã ẩn chủ đề. Các thẻ của chủ đề vẫn được giữ trong dữ liệu backup.');
}

function startSession(topicId: string, mode: 'due' | 'topic'): void {
  if (!topicId) {
    showToast('Chưa có chủ đề để học.');
    return;
  }
  const now = new Date();
  let cards = activeCards().filter((card) => card.topicId === topicId && !card.draft);
  cards = mode === 'due'
    ? cards.filter((card) => new Date(card.dueAt) <= now).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
    : cards.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  if (!cards.length) {
    showToast(mode === 'due' ? 'Chủ đề này chưa có thẻ đến hạn.' : 'Chủ đề này chưa có thẻ sẵn sàng.');
    return;
  }
  const session: StudySession = {
    id: uid('session'),
    topicId,
    mode,
    startedAt: nowIso(),
    cardIds: cards.map((card) => card.id),
    completedCardIds: [],
    ratingCounts: { again: 0, hard: 0, good: 0, easy: 0 }
  };
  data.sessions.push(session);
  syncItem('sessions', session);
  activeSession = {
    id: session.id,
    topicId,
    mode,
    queue: cards.map((card) => ({ cardId: card.id, attempts: { again: false, hard: false } })),
    flipped: false,
    completed: [],
    counts: { again: 0, hard: 0, good: 0, easy: 0 },
    startedAt: session.startedAt,
    initialCardIds: session.cardIds
  };
  render();
}

function rateCurrentCard(ratingInput: Rating): void {
  if (!activeSession) return;
  const item = activeSession.queue[0];
  if (!item) return;
  const card = data.cards.find((entry) => entry.id === item.cardId);
  if (!card) {
    activeSession.queue.shift();
    render();
    return;
  }

  let rating = ratingInput;
  if (rating === 'hard' && item.attempts.hard) rating = 'again';
  if (rating === 'again') item.attempts.again = true;
  if (rating === 'hard') item.attempts.hard = true;

  const now = new Date();
  const previousStage = card.stage;
  const previousDueAt = card.dueAt;
  const decision = resolveRating(card, rating, now, item.attempts);

  card.lastRating = rating;
  card.lastReviewedAt = now.toISOString();
  card.reps += 1;
  card.lapses += decision.lapsesDelta;
  card.stage = decision.nextStage;
  card.dueAt = decision.nextDueAt;
  card.scheduleState = decision.scheduleState;
  card.updatedAt = now.toISOString();
  syncItem('cards', card);

  const event: ReviewEvent = {
    id: uid('event'),
    cardId: card.id,
    topicId: card.topicId,
    rating,
    reviewedAt: now.toISOString(),
    previousStage,
    nextStage: decision.nextStage,
    previousDueAt,
    nextDueAt: decision.nextDueAt,
    sessionId: activeSession.id,
    final: decision.final
  };
  data.reviewEvents.push(event);
  syncItem('reviewEvents', event);

  activeSession.counts[rating] += 1;
  activeSession.queue.shift();

  if (decision.requeue === 'again') {
    const insertAt = Math.min(1, activeSession.queue.length);
    activeSession.queue.splice(insertAt, 0, item);
  } else if (decision.requeue === 'end') {
    activeSession.queue.push(item);
  } else if (decision.final) {
    if (!activeSession.completed.includes(card.id)) activeSession.completed.push(card.id);
  }

  activeSession.flipped = false;

  if (!activeSession.queue.length) {
    finishSession(false);
    return;
  }
  render();
}

function finishSession(exited: boolean): void {
  if (!activeSession) return;
  const session = data.sessions.find((item) => item.id === activeSession?.id);
  if (session) {
    session.endedAt = nowIso();
    session.completedCardIds = [...activeSession.completed];
    session.ratingCounts = { ...activeSession.counts };
    syncItem('sessions', session);
  }
  if (!exited) {
    sessionSummary = {
      sessionId: activeSession.id,
      topicId: activeSession.topicId,
      counts: { ...activeSession.counts },
      completed: [...activeSession.completed]
    };
  }
  activeSession = null;
  activeTab = 'review';
  render();
}

function exitSession(): void {
  if (!activeSession) return;
  const now = new Date();
  for (const item of activeSession.queue) {
    const card = data.cards.find((entry) => entry.id === item.cardId);
    if (card && card.scheduleState === 'learning') {
      card.dueAt = new Date(now.getTime() + 10 * 60000).toISOString();
      card.updatedAt = now.toISOString();
      syncItem('cards', card);
    }
  }
  finishSession(true);
}

function saveWriteBackFromForm(): void {
  if (!writeBackDraft) return;
  const content = document.querySelector<HTMLTextAreaElement>('#writeback-content')?.value.trim() ?? '';
  if (!content) {
    showToast('Anh viết vài dòng từ trí nhớ trước nhé.');
    return;
  }
  const cards = writeBackCards(writeBackDraft);
  const gradeToSave = writeBackDraft.content === content ? writeBackDraft.aiGrade : undefined;
  const item: WriteBack = {
    id: uid('writeback'),
    topicId: writeBackDraft.topicId,
    sessionId: writeBackDraft.sessionId,
    prompt: cards.map((card) => card.front).join(' · '),
    content,
    aiGrade: gradeToSave,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  data.writeBacks.push(item);
  syncItem('writeBacks', item);
  writeBackDraft = null;
  sessionSummary = null;
  activeTab = 'timeline';
  showToast('Đã lưu Write-back vào Timeline.');
}

function exportBackup(): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `bu-recall-backup-${localDateKey(new Date())}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function importBackup(file: File): Promise<void> {
  try {
    const parsed = JSON.parse(await file.text()) as AppData;
    if (!Array.isArray(parsed.topics) || !Array.isArray(parsed.cards)) throw new Error('Invalid backup');
    data = {
      ...data,
      ...parsed,
      cards: parsed.cards.map((card) => migrateCardImageIds(card)),
      settings: { ...data.settings, ...(parsed.settings ?? {}) }
    };
    persist();
    void reportCurrentDueInfo();
    if (currentUser) void pushAllLocal();
    showToast('Đã nhập backup.');
  } catch {
    showToast('File backup chưa hợp lệ.');
  }
}

function resetLocal(): void {
  if (!window.confirm('Xóa dữ liệu local trên thiết bị này? Dữ liệu đã lên Firebase vẫn còn khi đăng nhập lại.')) return;
  localStorage.removeItem(`bu-recall:v1:${scope}`);
  data = loadLocal(scope);
  parsedPreview = null;
  bulkTextCache = '';
  editingCardId = null;
  activeSession = null;
  sessionSummary = null;
  void reportCurrentDueInfo();
  render();
  showToast('Đã xóa dữ liệu local trên thiết bị này.');
}
