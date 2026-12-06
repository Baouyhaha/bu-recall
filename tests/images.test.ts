import { describe, expect, it } from 'vitest';
import {
  blobToDataUrl,
  compressionAttempts,
  dataUrlToBlob,
  decodedDataUrlSize,
  imageIdFromLegacyRef,
  imageSyncState,
  isWithinCardImageByteLimit,
  makeCardImageDocument,
  markImageRecordSynced,
  migrateCardImageIds,
  MAX_CARD_IMAGE_BYTES,
  type LocalCardImageRecord
} from '../src/images';
import type { Card } from '../src/types';

describe('card image compression limits', () => {
  it('starts at 1280px/WebP 0.8 and steps quality down before reducing the edge', () => {
    const attempts = compressionAttempts();
    expect(attempts.slice(0, 5)).toEqual([
      { maxEdge: 1280, quality: 0.8 },
      { maxEdge: 1280, quality: 0.7 },
      { maxEdge: 1280, quality: 0.6 },
      { maxEdge: 1280, quality: 0.5 },
      { maxEdge: 1024, quality: 0.8 }
    ]);
    expect(attempts.every((attempt) => attempt.maxEdge <= 1280)).toBe(true);
  });

  it('enforces the 200 KB hard limit per image', () => {
    expect(isWithinCardImageByteLimit({ size: MAX_CARD_IMAGE_BYTES } as Blob)).toBe(true);
    expect(isWithinCardImageByteLimit({ size: MAX_CARD_IMAGE_BYTES + 1 } as Blob)).toBe(false);
  });
});

describe('card image Firestore documents', () => {
  it('converts blobs to data URLs and back without changing bytes', async () => {
    const blob = new Blob(['abc'], { type: 'image/webp' });
    const dataUrl = await blobToDataUrl(blob);
    expect(dataUrl).toBe('data:image/webp;base64,YWJj');
    expect(decodedDataUrlSize(dataUrl)).toBe(3);

    const restored = dataUrlToBlob(dataUrl);
    expect(restored.type).toBe('image/webp');
    expect(restored.size).toBe(3);
    expect(await restored.text()).toBe('abc');
  });

  it('builds one Firestore document per image with size and timestamps', async () => {
    const blob = new Blob(['image'], { type: 'image/webp' });
    await expect(makeCardImageDocument(blob, '2026-10-06T00:00:00.000Z', '2026-10-06T01:00:00.000Z')).resolves.toEqual({
      dataUrl: 'data:image/webp;base64,aW1hZ2U=',
      mime: 'image/webp',
      sizeBytes: 5,
      createdAt: '2026-10-06T00:00:00.000Z',
      updatedAt: '2026-10-06T01:00:00.000Z'
    });
  });
});

describe('card image sync state', () => {
  it('moves an image record from pending to synced', () => {
    const record: LocalCardImageRecord = {
      id: 'img_1',
      blob: new Blob(['x'], { type: 'image/webp' }),
      type: 'image/webp',
      synced: false,
      createdAt: 1,
      updatedAt: 1
    };

    expect(imageSyncState(record.id, record)).toBe('pending');
    const synced = markImageRecordSynced(record, 2);
    expect(imageSyncState(synced.id, synced)).toBe('synced');
    expect(synced.updatedAt).toBe(2);
    expect(record.synced).toBe(false);
  });

  it('treats a missing image id as no image', () => {
    expect(imageSyncState(null)).toBe('none');
    expect(imageSyncState(undefined)).toBe('none');
  });
});

describe('legacy card image migration', () => {
  const baseCard: Card = {
    id: 'card_1',
    topicId: 'topic_1',
    front: 'Front',
    back: 'Back',
    tags: [],
    stage: 0,
    dueAt: '2026-10-06T00:00:00.000Z',
    scheduleState: 'new',
    reps: 0,
    lapses: 0,
    createdAt: '2026-10-06T00:00:00.000Z',
    updatedAt: '2026-10-06T00:00:00.000Z'
  };

  it('uses pendingId first and derives a stable id from a legacy path', () => {
    expect(imageIdFromLegacyRef({ pendingId: 'img_pending' })).toBe('img_pending');
    expect(imageIdFromLegacyRef({ path: 'users/user_1/card-images/img_old.webp' })).toBe('img_old');
    expect(imageIdFromLegacyRef({ url: 'https://example.test/image.webp' })).toBeNull();
  });

  it('moves legacy refs to image id fields and removes the old fields', () => {
    const migrated = migrateCardImageIds({
      ...baseCard,
      frontImage: { pendingId: 'img_front' },
      backImage: { path: 'users/user_1/card-images/img_back.webp' }
    });

    expect(migrated.frontImageId).toBe('img_front');
    expect(migrated.backImageId).toBe('img_back');
    expect(migrated).not.toHaveProperty('frontImage');
    expect(migrated).not.toHaveProperty('backImage');
  });

  it('keeps existing image ids when both old and new fields are present', () => {
    const migrated = migrateCardImageIds({
      ...baseCard,
      frontImageId: 'img_new',
      frontImage: { pendingId: 'img_old' }
    });
    expect(migrated.frontImageId).toBe('img_new');
  });
});
