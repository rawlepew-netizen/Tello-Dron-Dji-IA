import type { CinematicShotMode, RecordedClip } from '../types/tello';
import { TelloNativeUdp, isNativeAndroid } from './telloNative';

const DB_NAME = 'telloaero_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'clips';

interface StoredClipRecord {
  id: string;
  blob: Blob;
  filename: string;
  durationSec: number;
  mode: CinematicShotMode;
  createdAt: string;
  kind: 'video' | 'panorama';
  savedAtMs: number;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(reader.error || new Error('Error leyendo archivo'));
    reader.readAsDataURL(blob);
  });
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Error abriendo IndexedDB'));
  });
}

export async function saveClipToPhoneStorage(
  clip: Omit<RecordedClip, 'url'>,
  blob: Blob
): Promise<void> {
  const db = await openMediaDb();
  const record: StoredClipRecord = {
    id: clip.id,
    blob,
    filename: clip.filename,
    durationSec: clip.durationSec,
    mode: clip.mode,
    createdAt: clip.createdAt,
    kind: clip.kind || 'video',
    savedAtMs: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Error guardando clip'));
  });
  db.close();
}

export async function loadClipsFromPhoneStorage(): Promise<
  Array<RecordedClip & { blob: Blob }>
> {
  try {
    const db = await openMediaDb();
    const records = await new Promise<StoredClipRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredClipRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    records.sort((a, b) => b.savedAtMs - a.savedAtMs);
    return records.slice(0, 20).map((r) => ({
      id: r.id,
      url: URL.createObjectURL(r.blob),
      blob: r.blob,
      filename: r.filename,
      durationSec: r.durationSec,
      mode: r.mode,
      createdAt: r.createdAt,
      kind: r.kind,
    }));
  } catch {
    return [];
  }
}

export async function deleteClipFromPhoneStorage(id: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function shareOrSaveToPhoneGallery(
  blob: Blob,
  filename: string,
  kind: 'video' | 'panorama' = filename.toLowerCase().endsWith('.png') ? 'panorama' : 'video'
): Promise<'gallery' | 'shared' | 'downloaded'> {
  if (isNativeAndroid()) {
    const base64 = await blobToBase64(blob);
    await TelloNativeUdp.saveMediaToGallery({
      base64,
      filename,
      mimeType: blob.type || (kind === 'panorama' ? 'image/png' : 'video/mp4'),
      kind,
    });
    return 'gallery';
  }

  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
  };
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({
        files: [file],
        title: 'Toma DJI Tello',
      });
      return 'shared';
    } catch {
      // Fallback to direct download if user cancels share sheet
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
