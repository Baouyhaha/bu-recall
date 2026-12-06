export interface PushConfig {
  serverUrl: string;
  vapidPublicKey: string;
  endpoint: string;
}

const PUSH_CONFIG_KEY = 'bu-recall:push-config:v1';

export function defaultPushConfig(): PushConfig {
  return { serverUrl: '', vapidPublicKey: '', endpoint: '' };
}

export function loadPushConfig(): PushConfig {
  try {
    const raw = localStorage.getItem(PUSH_CONFIG_KEY);
    if (!raw) return defaultPushConfig();
    return { ...defaultPushConfig(), ...(JSON.parse(raw) as Partial<PushConfig>) };
  } catch {
    return defaultPushConfig();
  }
}

export function savePushConfig(config: PushConfig): void {
  localStorage.setItem(PUSH_CONFIG_KEY, JSON.stringify(config));
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function normalizeServerUrl(serverUrl: string): string {
  return serverUrl.trim().replace(/\/+$/, '');
}

async function postToWorker(serverUrl: string, path: string, body: unknown): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${normalizeServerUrl(serverUrl)}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error('Không gọi được máy chủ push. Anh kiểm tra lại Worker URL nhé.');
  }
  if (!response.ok) {
    throw new Error(`Máy chủ push báo lỗi ${response.status}.`);
  }
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function subscribeToPush(config: PushConfig, reminderTime: string): Promise<PushConfig> {
  if (!pushSupported()) {
    throw new Error('Thiết bị này chưa hỗ trợ push. Trên iPhone, anh mở app từ icon Màn hình chính (iOS 16.4 trở lên) rồi thử lại.');
  }
  if (!config.serverUrl.trim() || !config.vapidPublicKey.trim()) {
    throw new Error('Anh điền Worker URL và VAPID public key trước nhé.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Quyền thông báo chưa được cấp nên chưa đăng ký push được.');
  }
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey.trim()) as BufferSource
    });
  }
  await postToWorker(config.serverUrl, '/subscribe', {
    subscription: subscription.toJSON(),
    reminderTime,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
  });
  const next: PushConfig = {
    serverUrl: normalizeServerUrl(config.serverUrl),
    vapidPublicKey: config.vapidPublicKey.trim(),
    endpoint: subscription.endpoint
  };
  savePushConfig(next);
  return next;
}

export async function refreshPushSchedule(config: PushConfig, reminderTime: string): Promise<void> {
  if (!config.endpoint || !config.serverUrl || !pushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    await postToWorker(config.serverUrl, '/subscribe', {
      subscription: subscription.toJSON(),
      reminderTime,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      keepLastSent: true
    });
  } catch {
    // Không chặn việc đổi giờ nhắc trong app nếu máy chủ push tạm lỗi.
  }
}

export async function unsubscribeFromPush(config: PushConfig): Promise<PushConfig> {
  if ('serviceWorker' in navigator) {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) await subscription.unsubscribe();
    } catch {
      // Vẫn tiếp tục gỡ phía máy chủ.
    }
  }
  if (config.serverUrl && config.endpoint) {
    try {
      await postToWorker(config.serverUrl, '/unsubscribe', { endpoint: config.endpoint });
    } catch {
      // Máy chủ có thể đã mất đăng ký; coi như đã gỡ phía thiết bị.
    }
  }
  const next: PushConfig = { ...config, endpoint: '' };
  savePushConfig(next);
  return next;
}

export interface DueInfoPayload {
  dueCount: number;
  nextDueAt: string | null;
  nextDueCount?: number;
  timeZone: string;
}

export async function reportDueInfo(config: PushConfig, payload: DueInfoPayload): Promise<void> {
  if (!config.serverUrl || !pushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    await postToWorker(config.serverUrl, '/due', {
      endpoint: subscription.endpoint,
      dueCount: Math.max(0, Math.floor(payload.dueCount)),
      nextDueAt: payload.nextDueAt,
      nextDueCount: Math.max(0, Math.floor(payload.nextDueCount ?? 0)),
      timeZone: payload.timeZone
    });
  } catch {
    // Nhắc đến hạn là tính năng nền; lỗi tạm thời không được làm phiền người dùng.
  }
}

export async function sendTestPush(config: PushConfig): Promise<void> {
  if (!config.serverUrl || !config.endpoint) {
    throw new Error('Chưa có đăng ký push để gửi thử.');
  }
  await postToWorker(config.serverUrl, '/test', { endpoint: config.endpoint });
}
