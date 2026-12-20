import { idTime } from '../lib/storage/db';
import { withDuration } from './webm';

/**
 * Screen recordings. The video is written to the extension's private file
 * storage (OPFS) one chunk per second, each chunk its own file, so a crash
 * or a closed browser loses at most the last second. Details about each
 * recording live in their own IndexedDB database. Nothing leaves the computer.
 */

export type RecordingStatus = 'recording' | 'done' | 'recovered';
export type RecordingSource = 'tab' | 'window' | 'screen' | 'browser';

export interface RecordingMeta {
  id: string;
  title: string;
  url: string;
  createdAt: number;
  status: RecordingStatus;
  /** Recorded time, without pauses. */
  durationMs: number;
  bytes: number;
  chunks: number;
  mime: string;
  width: number;
  height: number;
  mic: boolean;
  tabAudio: boolean;
  source: RecordingSource;
  fps?: number;
}

const DB_NAME = 'hushshot-recordings';
const STORE = 'recordings';
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('createdAt', 'createdAt');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function putRecording(meta: RecordingMeta): Promise<void> {
  const db = await openDb();
  await done(db.transaction(STORE, 'readwrite').objectStore(STORE).put(meta));
}

export async function getRecording(id: string): Promise<RecordingMeta | undefined> {
  const db = await openDb();
  return done(db.transaction(STORE).objectStore(STORE).get(id));
}

export async function updateRecording(id: string, patch: Partial<RecordingMeta>): Promise<RecordingMeta | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const cur = (await done(store.get(id))) as RecordingMeta | undefined;
  if (!cur) return undefined;
  const next = { ...cur, ...patch, id };
  await done(store.put(next));
  return next;
}

/** Newest first. */
export async function listRecordings(limit = 50): Promise<RecordingMeta[]> {
  const db = await openDb();
  const out: RecordingMeta[] = [];
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).index('createdAt').openCursor(null, 'prev');
    req.onsuccess = () => {
      const c = req.result;
      if (!c || out.length >= limit) return resolve(out);
      out.push(c.value as RecordingMeta);
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

// ---- video chunks in OPFS ----

async function folder(id: string, create: boolean): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const all = await root.getDirectoryHandle('recordings', { create: true });
  return all.getDirectoryHandle(id, { create });
}

const chunkName = (seq: number) => `${String(seq).padStart(6, '0')}.part`;

/** Save one chunk as its own file; finished files survive a crash. */
export async function writeChunk(id: string, seq: number, data: Blob): Promise<void> {
  const dir = await folder(id, true);
  const handle = await dir.getFileHandle(chunkName(seq), { create: true });
  const w = await handle.createWritable();
  await w.write(data);
  await w.close();
}

/** All chunks in order, as one file with its duration set so players can seek. */
export async function readVideo(meta: RecordingMeta): Promise<Blob> {
  const dir = await folder(meta.id, false);
  const files: File[] = [];
  for await (const [name, handle] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind === 'file' && name.endsWith('.part')) files.push(await (handle as FileSystemFileHandle).getFile());
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  const raw = new Blob(files, { type: meta.mime });
  // WebM from MediaRecorder has no duration; MP4 (fragmented) carries its own timing.
  return meta.mime === 'video/webm' ? withDuration(raw, meta.durationMs) : raw;
}

const MP4_COPY = 'converted.mp4';
const MP4_TEMP = 'converting.tmp';

/**
 * An MP4 copy of a WebM recording, made once and kept beside it (deleted with
 * it). Converting reads the recording a piece at a time and writes to disk.
 */
export async function mp4Copy(meta: RecordingMeta, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<File> {
  const dir = await folder(meta.id, false);
  try {
    const kept = await (await dir.getFileHandle(MP4_COPY)).getFile();
    if (kept.size > 0) return kept;
  } catch {
    /* not converted yet */
  }
  const { webmToMp4 } = await import('./to-mp4');
  const temp = await dir.getFileHandle(MP4_TEMP, { create: true });
  const out = await temp.createWritable();
  try {
    await webmToMp4(await readVideo(meta), out, { onProgress, signal });
    await out.close();
  } catch (e) {
    await out.abort().catch(() => {});
    await dir.removeEntry(MP4_TEMP).catch(() => {});
    throw e;
  }
  // Only a finished file gets the real name, so a cancelled or crashed conversion is never reused.
  await (temp as FileSystemFileHandle & { move(name: string): Promise<void> }).move(MP4_COPY);
  return (await dir.getFileHandle(MP4_COPY)).getFile();
}

async function deleteFolder(id: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const all = await root.getDirectoryHandle('recordings', { create: true });
  try {
    await all.removeEntry(id, { recursive: true });
  } catch (e) {
    if ((e as DOMException).name !== 'NotFoundError') throw e; // no video saved yet
  }
}

/** Delete video folders that belong to no recording. Folders of recordings started at or after `before` are kept. */
export async function deleteLeftoverVideo(before: number): Promise<number> {
  const root = await navigator.storage.getDirectory();
  const all = await root.getDirectoryHandle('recordings', { create: true });
  const names: string[] = [];
  for await (const [name] of all as unknown as AsyncIterable<[string, FileSystemHandle]>) names.push(name);
  // Listed after the folders: a recording is always saved before its folder.
  const known = new Set((await listRecordings(Infinity)).map((r) => r.id));
  const left = names.filter((id) => !known.has(id) && idTime(id) < before);
  for (const id of left) await deleteFolder(id).catch(() => {}); // in use: next time
  return left.length;
}

export async function deleteRecording(id: string): Promise<void> {
  // The video goes first: if it can't be deleted (a file is in use), the recording stays listed so it can be tried again.
  await deleteFolder(id);
  const db = await openDb();
  await done(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id));
}
