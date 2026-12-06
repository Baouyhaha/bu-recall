import type { Card } from './types';
import { nowIso, uid } from './utils';

// Logic thuần — test được bằng vitest.

export const MAX_CARD_IMAGE_BYTES = 200 * 1024;
export const CARD_IMAGE_EDGE_STEPS = [1280, 1024, 896, 768, 640, 512] as const;
export const CARD_IMAGE_QUALITIES = [0.8, 0.7, 0.6, 0.5] as const;

export interface CardImageDocument {
  dataUrl: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface LocalCardImageRecord {
  id: string;
  blob: Blob;
  type: string;
  synced: boolean;
  createdAt: number;
  updatedAt: number;
}

export type CardImageSyncState = 'none' | 'pending' | 'synced';

export interface CompressionAttempt {
  maxEdge: number;
  quality: number;
}

export function compressionAttempts(): CompressionAttempt[] {
  return CARD_IMAGE_EDGE_STEPS.flatMap((maxEdge) =>
    CARD_IMAGE_QUALITIES.map((quality) => ({ maxEdge, quality }))
  );
}

export function isWithinCardImageByteLimit(blob: Pick<Blob, 'size'>): boolean {
  return blob.size <= MAX_CARD_IMAGE_BYTES;
}

/** Trạng thái đồng bộ của một ảnh: chưa có, còn chờ ghi Firestore, hoặc đã ghi xong. */
export function imageSyncState(
  imageId?: string | null,
  record?: Pick<LocalCardImageRecord, 'synced'> | null
): CardImageSyncState {
  if (!imageId) return 'none';
  return record?.synced ? 'synced' : 'pending';
}

export function markImageRecordSynced<T extends LocalCardImageRecord>(record: T, now = Date.now()): T {
  return { ...record, synced: true, updatedAt: now };
}

export function decodedDataUrlSize(dataUrl: string): number {
  const payload = dataUrl.split(',', 2)[1] ?? '';
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${blob.type || 'image/jpeg'};base64,${btoa(binary)}`;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!match) throw new Error('invalid-data-url');
  const mime = match[1] || 'application/octet-stream';
  const payload = match[3];
  if (!match[2]) return new Blob([decodeURIComponent(payload)], { type: mime });

  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

export async function makeCardImageDocument(
  blob: Blob,
  createdAt = nowIso(),
  updatedAt = createdAt
): Promise<CardImageDocument> {
  return {
    dataUrl: await blobToDataUrl(blob),
    mime: blob.type || 'image/jpeg',
    sizeBytes: blob.size,
    createdAt,
    updatedAt
  };
}

// Di trú bản ghi thẻ cũ (frontImage/backImage) sang frontImageId/backImageId.

export interface LegacyCardImageRef {
  pendingId?: string | null;
  path?: string | null;
  url?: string | null;
}

type CardWithLegacyImages = Card & {
  frontImage?: LegacyCardImageRef | null;
  backImage?: LegacyCardImageRef | null;
};

/** Lấy imageId ổn định từ ref cũ: ưu tiên pendingId, sau đó là tên file trong path cũ. */
export function imageIdFromLegacyRef(ref?: LegacyCardImageRef | null): string | null {
  if (!ref) return null;
  if (ref.pendingId) return ref.pendingId;
  if (ref.path) {
    const fileName = ref.path.split('/').pop() ?? '';
    return fileName.replace(/\.[^.]+$/, '') || null;
  }
  return null;
}

export function migrateCardImageIds(card: CardWithLegacyImages): Card {
  const migrated: CardWithLegacyImages = {
    ...card,
    frontImageId: card.frontImageId ?? imageIdFromLegacyRef(card.frontImage),
    backImageId: card.backImageId ?? imageIdFromLegacyRef(card.backImage)
  };
  delete migrated.frontImage;
  delete migrated.backImage;
  return migrated;
}

// IndexedDB: kho ảnh local của thẻ. Cùng một store giữ cả ảnh chờ đồng bộ
// (synced=false) lẫn cache ảnh đã lấy từ Firestore (synced=true).

const DB_NAME = 'bu-recall-images';
const STORE_NAME = 'pendingImages';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function idbRequest<T>(run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const request = run(tx.objectStore(STORE_NAME));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })
  );
}

function normalizeRecord(record: Partial<LocalCardImageRecord> & { id: string; blob: Blob }): LocalCardImageRecord {
  const now = Date.now();
  return {
    id: record.id,
    blob: record.blob,
    type: record.type || record.blob.type || 'image/jpeg',
    synced: record.synced === true,
    createdAt: record.createdAt ?? now,
    updatedAt: record.updatedAt ?? record.createdAt ?? now
  };
}

export async function saveLocalImage(blob: Blob): Promise<string> {
  const id = uid('img');
  await saveLocalImageWithId(id, blob, false);
  return id;
}

export async function saveLocalImageWithId(id: string, blob: Blob, synced: boolean): Promise<void> {
  const now = Date.now();
  const existing = await getLocalImageRecord(id).catch(() => null);
  await idbRequest((store) =>
    store.put({
      id,
      blob,
      type: blob.type || 'image/jpeg',
      synced,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    } satisfies LocalCardImageRecord)
  );
}

export async function getLocalImageRecord(id: string): Promise<LocalCardImageRecord | null> {
  const record = await idbRequest((store) => store.get(id));
  return record ? normalizeRecord(record as Partial<LocalCardImageRecord> & { id: string; blob: Blob }) : null;
}

export async function getLocalImage(id: string): Promise<Blob | null> {
  return (await getLocalImageRecord(id))?.blob ?? null;
}

export async function listLocalImages(): Promise<LocalCardImageRecord[]> {
  const records = await idbRequest((store) => store.getAll());
  return (records as Array<Partial<LocalCardImageRecord> & { id: string; blob: Blob }>).map(normalizeRecord);
}

export async function markLocalImageSynced(id: string): Promise<void> {
  const record = await getLocalImageRecord(id);
  if (!record) return;
  const synced = markImageRecordSynced(record);
  await idbRequest((store) => store.put(synced));
}

export async function deleteLocalImage(id: string): Promise<void> {
  await idbRequest((store) => store.delete(id));
}

// Nén phía máy khách: bắt đầu ở cạnh 1280px/WebP 0.8, hạ dần quality và cạnh
// cho tới khi mỗi ảnh không vượt trần 200 KB.

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

interface LoadedImage {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  dispose: () => void;
}

async function loadImage(input: Blob): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(input);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, width, height) => ctx.drawImage(bitmap, 0, 0, width, height),
        dispose: () => bitmap.close()
      };
    } catch {
      // Một số trình duyệt không decode được định dạng này bằng createImageBitmap; thử bằng thẻ Image.
    }
  }

  const objectUrl = URL.createObjectURL(input);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image-load-failed'));
      img.src = objectUrl;
    });
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (ctx, width, height) => ctx.drawImage(image, 0, 0, width, height),
      dispose: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

async function encodeCanvas(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const webp = await canvasToBlob(canvas, 'image/webp', quality);
  if (webp?.type === 'image/webp') return webp;
  return canvasToBlob(canvas, 'image/jpeg', quality);
}

export async function compressImage(input: Blob): Promise<Blob> {
  const source = await loadImage(input);
  try {
    if (!source.width || !source.height) throw new Error('image-size-unknown');
    let smallest: Blob | null = null;

    for (const attempt of compressionAttempts()) {
      const scale = Math.min(1, attempt.maxEdge / Math.max(source.width, source.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas-unavailable');
      source.draw(ctx, canvas.width, canvas.height);

      const candidate = await encodeCanvas(canvas, attempt.quality);
      if (!candidate) continue;
      if (!smallest || candidate.size < smallest.size) smallest = candidate;
      if (isWithinCardImageByteLimit(candidate)) return candidate;
    }

    if (smallest && isWithinCardImageByteLimit(smallest)) return smallest;
    throw new Error('image-too-large-after-compression');
  } finally {
    source.dispose();
  }
}
