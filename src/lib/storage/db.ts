import type { CaptureRecord, CaptureSummary } from '../types';

/**
 * Capture storage. Image data lives in IndexedDB (never chrome.storage), which
 * is shared by every context of the extension origin: service worker,
 * offscreen document and pages.
 */
const DB_NAME = 'localcapture';
const DB_VERSION = 1;
const CAPTURES = 'captures';
const BLOBS = 'blobs';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CAPTURES)) {
        const s = db.createObjectStore(CAPTURES, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export function newId(): string {
  return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}

export async function putBlob(key: string, blob: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(BLOBS, 'readwrite');
  tx.objectStore(BLOBS).put(blob, key);
  await txDone(tx);
}

export async function getBlob(key: string): Promise<Blob | undefined> {
  const db = await openDb();
  return done(db.transaction(BLOBS).objectStore(BLOBS).get(key) as IDBRequest<Blob | undefined>);
}

export async function putCapture(rec: CaptureRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(CAPTURES, 'readwrite');
  tx.objectStore(CAPTURES).put(rec);
  await txDone(tx);
}

export async function getCapture(id: string): Promise<CaptureRecord | undefined> {
  const db = await openDb();
  return done(db.transaction(CAPTURES).objectStore(CAPTURES).get(id) as IDBRequest<CaptureRecord | undefined>);
}

/** Read-modify-write in a single transaction. */
export async function updateCapture(
  id: string,
  fn: (rec: CaptureRecord) => CaptureRecord | void,
): Promise<CaptureRecord> {
  const db = await openDb();
  const tx = db.transaction(CAPTURES, 'readwrite');
  const store = tx.objectStore(CAPTURES);
  const rec = (await done(store.get(id))) as CaptureRecord | undefined;
  if (!rec) throw new Error(`Capture ${id} not found`);
  const next = fn(rec) ?? rec;
  store.put(next);
  await txDone(tx);
  return next;
}

export const summary = (r: CaptureRecord): CaptureSummary => ({
  id: r.id,
  createdAt: r.createdAt,
  title: r.title,
  url: r.url,
  width: r.width,
  height: r.height,
  thumbKey: r.thumbKey,
  status: r.status,
  bytes: r.tileBytes,
});

export async function listCaptures(limit = 20): Promise<CaptureSummary[]> {
  const db = await openDb();
  const out: CaptureSummary[] = [];
  const tx = db.transaction(CAPTURES);
  const cursorReq = tx.objectStore(CAPTURES).index('createdAt').openCursor(null, 'prev');
  await new Promise<void>((resolve, reject) => {
    cursorReq.onsuccess = () => {
      const c = cursorReq.result;
      if (!c || out.length >= limit) return resolve();
      out.push(summary(c.value as CaptureRecord));
      c.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
  return out;
}

/** When each capture was taken, newest first, without reading the captures themselves. */
export async function captureTimes(): Promise<{ id: string; createdAt: number }[]> {
  const db = await openDb();
  const out: { id: string; createdAt: number }[] = [];
  return new Promise((resolve, reject) => {
    const req = db.transaction(CAPTURES).objectStore(CAPTURES).index('createdAt').openKeyCursor(null, 'prev');
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return resolve(out);
      out.push({ id: String(c.primaryKey), createdAt: Number(c.key) });
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/** Everything stored for a capture has a key starting "<id>/": pictures, the small preview and a print-style PDF. */
const blobsOf = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);

export async function deleteCapture(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([CAPTURES, BLOBS], 'readwrite');
  tx.objectStore(CAPTURES).delete(id);
  tx.objectStore(BLOBS).delete(blobsOf(id));
  await txDone(tx);
}

/** The time in an id from newId(). */
export const idTime = (id: string): number => parseInt(id.split('-')[0], 36);

/**
 * Delete stored files that belong to no capture: left by a capture that was cut
 * off (Chrome closed or crashed), or by versions that didn't clean up. Files of
 * captures started at or after `before` are kept, as they may still be running.
 * Returns how many files were deleted.
 */
export async function deleteLeftoverBlobs(before: number): Promise<number> {
  const db = await openDb();
  const tx = db.transaction([CAPTURES, BLOBS], 'readwrite');
  const [ids, keys] = await Promise.all([done(tx.objectStore(CAPTURES).getAllKeys()), done(tx.objectStore(BLOBS).getAllKeys())]);
  const known = new Set(ids.map(String));
  const left = keys.map(String).filter((k) => {
    const id = k.split('/')[0];
    return !known.has(id) && idTime(id) < before;
  });
  for (const k of left) tx.objectStore(BLOBS).delete(k);
  await txDone(tx);
  return left.length;
}
