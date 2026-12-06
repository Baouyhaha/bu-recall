import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  type Firestore
} from 'firebase/firestore';
import type { CardImageDocument } from './images';

export async function syncDocument(
  db: Firestore,
  uid: string,
  collectionName: string,
  id: string,
  value: unknown
): Promise<void> {
  const cleanValue = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  await setDoc(doc(db, 'users', uid, collectionName, id), cleanValue, { merge: true });
}

export async function deleteCloudDocument(
  db: Firestore,
  uid: string,
  collectionName: string,
  id: string
): Promise<void> {
  await deleteDoc(doc(db, 'users', uid, collectionName, id));
}

export async function getCardImageDocument(
  db: Firestore,
  uid: string,
  imageId: string
): Promise<CardImageDocument | null> {
  const snapshot = await getDoc(doc(db, 'users', uid, 'cardImages', imageId));
  return snapshot.exists() ? (snapshot.data() as CardImageDocument) : null;
}

export function subscribeUserCollection<T extends { id: string; updatedAt?: string }>(
  db: Firestore,
  uid: string,
  collectionName: string,
  onItems: (items: T[]) => void,
  onError: (error: Error) => void
): () => void {
  const ref = collection(db, 'users', uid, collectionName);
  return onSnapshot(
    ref,
    (snapshot) => {
      const items = snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as object) }) as T);
      onItems(items);
    },
    (error) => onError(error)
  );
}
