// BU Recall — máy chủ push miễn phí trên Cloudflare Workers.
// Gửi thông báo nhắc ôn mỗi ngày theo giờ người dùng chọn, kể cả khi app đã đóng.
// Cần: KV binding tên SUBS, secrets VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY, cron */15 * * * *

const textEncoder = new TextEncoder();

function b64urlDecode(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function b64urlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function importVapidPrivateKey(env) {
  const publicBytes = b64urlDecode(env.VAPID_PUBLIC_KEY);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64urlEncode(publicBytes.slice(1, 33)),
    y: b64urlEncode(publicBytes.slice(33, 65)),
    d: env.VAPID_PRIVATE_KEY
  };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

async function createVapidJwt(env, audience) {
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = {
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: env.VAPID_SUBJECT || 'mailto:baouyhaha@gmail.com'
  };
  const signingInput = `${b64urlEncode(textEncoder.encode(JSON.stringify(header)))}.${b64urlEncode(
    textEncoder.encode(JSON.stringify(payload))
  )}`;
  const key = await importVapidPrivateKey(env);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    textEncoder.encode(signingInput)
  );
  return `${signingInput}.${b64urlEncode(new Uint8Array(signature))}`;
}

async function hkdf(salt, ikm, info, lengthBits) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    lengthBits
  );
  return new Uint8Array(bits);
}

async function encryptPayload(subscription, payloadText) {
  const uaPublic = b64urlDecode(subscription.keys.p256dh);
  const authSecret = b64urlDecode(subscription.keys.auth);

  const serverKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits'
  ]);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeyPair.publicKey));
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, serverKeyPair.privateKey, 256)
  );

  const ikm = await hkdf(
    authSecret,
    ecdhSecret,
    concatBytes(textEncoder.encode('WebPush: info\0'), uaPublic, serverPublic),
    256
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, textEncoder.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(salt, ikm, textEncoder.encode('Content-Encoding: nonce\0'), 96);

  const plaintext = concatBytes(textEncoder.encode(payloadText), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, plaintext)
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concatBytes(salt, recordSize, new Uint8Array([serverPublic.length]), serverPublic, ciphertext);
}

async function sendPush(env, subscription, payloadObject) {
  const endpoint = subscription.endpoint;
  const audience = new URL(endpoint).origin;
  const jwt = await createVapidJwt(env, audience);
  const body = await encryptPayload(subscription, JSON.stringify(payloadObject));
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      TTL: '86400',
      Urgency: 'normal',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`
    },
    body
  });
  return response.status;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}

function localNow(timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: hour * 60 + Number(get('minute'))
  };
}

function parseReminderMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '20:00'));
  if (!match) return 20 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

function timestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isQuietMinutes(minutes) {
  return minutes >= 23 * 60 || minutes < 7 * 60;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return jsonResponse({}, 204);
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/') {
      return new Response('BU Recall push worker OK', { status: 200 });
    }

    if (request.method === 'POST' && url.pathname === '/subscribe') {
      const body = await request.json().catch(() => null);
      const subscription = body?.subscription;
      if (!subscription?.endpoint?.startsWith('https://')) {
        return jsonResponse({ error: 'subscription không hợp lệ' }, 400);
      }
      const key = await sha256Hex(subscription.endpoint);
      const existingRaw = await env.SUBS.get(key);
      const existing = existingRaw ? JSON.parse(existingRaw) : null;
      const record = {
        subscription,
        reminderTime: body.reminderTime || '20:00',
        timeZone: body.timeZone || 'Asia/Ho_Chi_Minh',
        lastSent: body.keepLastSent && existing ? existing.lastSent || '' : existing?.lastSent || '',
        lastReminderSentAt: existing?.lastReminderSentAt || null,
        dueCount: existing?.dueCount || 0,
        nextDueAt: existing?.nextDueAt || null,
        nextDueCount: existing?.nextDueCount || 0,
        dueUpdatedAt: existing?.dueUpdatedAt || null,
        lastDueNotifiedAt: existing?.lastDueNotifiedAt || null,
        lastDueNotifiedCount: existing?.lastDueNotifiedCount || 0
      };
      await env.SUBS.put(key, JSON.stringify(record));
      return jsonResponse({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/unsubscribe') {
      const body = await request.json().catch(() => null);
      if (body?.endpoint) await env.SUBS.delete(await sha256Hex(body.endpoint));
      return jsonResponse({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/due') {
      const body = await request.json().catch(() => null);
      if (!body?.endpoint?.startsWith('https://')) {
        return jsonResponse({ error: 'endpoint không hợp lệ' }, 400);
      }
      const key = await sha256Hex(body.endpoint);
      const raw = await env.SUBS.get(key);
      if (!raw) return jsonResponse({ error: 'chưa có đăng ký này' }, 404);
      const record = JSON.parse(raw);
      const nextDueTime = Date.parse(String(body.nextDueAt || ''));
      record.dueCount = Math.max(0, Math.floor(Number(body.dueCount) || 0));
      record.nextDueAt = Number.isFinite(nextDueTime) ? new Date(nextDueTime).toISOString() : null;
      record.nextDueCount = Math.max(0, Math.floor(Number(body.nextDueCount) || 0));
      record.timeZone = body.timeZone || record.timeZone || 'Asia/Ho_Chi_Minh';
      record.dueUpdatedAt = new Date().toISOString();
      await env.SUBS.put(key, JSON.stringify(record));
      return jsonResponse({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/test') {
      const body = await request.json().catch(() => null);
      if (!body?.endpoint) return jsonResponse({ error: 'thiếu endpoint' }, 400);
      const key = await sha256Hex(body.endpoint);
      const raw = await env.SUBS.get(key);
      if (!raw) return jsonResponse({ error: 'chưa có đăng ký này' }, 404);
      const record = JSON.parse(raw);
      const status = await sendPush(env, record.subscription, {
        title: 'BU Recall',
        body: 'Thông báo đẩy đã hoạt động. Từ giờ app đóng hẳn vẫn nhắc ôn được nhé anh.',
        url: '/'
      });
      if (status === 404 || status === 410) {
        await env.SUBS.delete(key);
        return jsonResponse({ error: 'đăng ký đã hết hạn, anh đăng ký lại' }, 410);
      }
      return jsonResponse({ ok: true, pushStatus: status });
    }

    return jsonResponse({ error: 'not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    const list = await env.SUBS.list();
    for (const item of list.keys) {
      const raw = await env.SUBS.get(item.name);
      if (!raw) continue;
      const record = JSON.parse(raw);
      const timeZone = record.timeZone || 'Asia/Ho_Chi_Minh';
      const now = localNow(timeZone);
      const nowMs = Date.now();
      const reminderMinutes = parseReminderMinutes(record.reminderTime);
      const diff = now.minutes - reminderMinutes;

      // Nhắc cố định theo giờ đã chọn (mặc định 20:00), tối đa một lần mỗi ngày.
      if (diff >= 0 && diff < 15 && record.lastSent !== now.dateKey) {
        const status = await sendPush(env, record.subscription, {
          title: 'BU Recall nhắc ôn',
          body: 'Đã tới giờ ôn tập. Mở app xem thẻ đến hạn và giữ streak hôm nay nhé anh.',
          url: '/'
        });
        if (status === 404 || status === 410) {
          await env.SUBS.delete(item.name);
          continue;
        }
        record.lastSent = now.dateKey;
        record.lastReminderSentAt = nowMs;
        await env.SUBS.put(item.name, JSON.stringify(record));
        // Vừa nhắc cố định xong thì không nhắc thêm vì thẻ đến hạn trong cùng lượt.
        continue;
      }

      // Nhắc thêm khi có thẻ đến hạn. App báo dueCount tại thời điểm cập nhật và
      // nextDueAt/nextDueCount cho (các) thẻ sắp tới hạn; khi nextDueAt đã qua,
      // các thẻ đó được cộng vào số đang đến hạn mà worker đang biết.
      const reportedDueCount = Math.max(0, Math.floor(Number(record.dueCount) || 0));
      const nextDueMs = timestampMs(record.nextDueAt);
      const nextDueReached = nextDueMs > 0 && nextDueMs <= nowMs;
      const dueCount = reportedDueCount + (nextDueReached ? Math.max(1, Number(record.nextDueCount) || 0) : 0);
      const lastDueNotifiedMs = timestampMs(record.lastDueNotifiedAt);
      const lastDueNotifiedCount = Math.max(0, Math.floor(Number(record.lastDueNotifiedCount) || 0));
      const lastReminderSentMs = timestampMs(record.lastReminderSentAt);
      const hasDueCards = dueCount > 0;
      const minimumGapPassed = !lastDueNotifiedMs || nowMs - lastDueNotifiedMs >= 60 * 60 * 1000;
      const countIncreasedOrStale =
        dueCount > lastDueNotifiedCount || !lastDueNotifiedMs || nowMs - lastDueNotifiedMs >= 2 * 60 * 60 * 1000;
      const dailyReminderIsRecent = lastReminderSentMs > 0 && nowMs - lastReminderSentMs < 30 * 60 * 1000;

      if (
        hasDueCards &&
        !isQuietMinutes(now.minutes) &&
        minimumGapPassed &&
        countIncreasedOrStale &&
        !dailyReminderIsRecent
      ) {
        const status = await sendPush(env, record.subscription, {
          title: 'BU Recall',
          body: `Bạn có ${dueCount} thẻ đến hạn ôn tập rồi`,
          url: '/'
        });
        if (status === 404 || status === 410) {
          await env.SUBS.delete(item.name);
          continue;
        }
        record.lastDueNotifiedAt = nowMs;
        record.lastDueNotifiedCount = dueCount;
        await env.SUBS.put(item.name, JSON.stringify(record));
      }
    }
  }
};
