/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Persistent Browser Offline Storage Manager (IndexedDB + OPFS Hybrid)
 * Stores multi-megabyte 24h RINEX .obs/.nav files, IGS .SP3 precise orbit files,
 * and ANTEX .atx calibration files directly in client-side persistent storage.
 * 
 * Uses IndexedDB as a resilient, permission-free persistent layer across all browsers
 * and iframes, backed by Origin Private File System (OPFS) when supported.
 */

const RINEX_DIR_NAME = 'gnss_rinex_files';
const SP3_DIR_NAME = 'gnss_sp3_files';
const CLK_DIR_NAME = 'gnss_clk_files';
const ATX_DIR_NAME = 'gnss_atx_files';

const DB_NAME = 'bsr_gnss_offline_storage_v1';
const DB_VERSION = 1;
const STORE_NAME = 'files';

// In-memory hot caches for instant synchronous lookups
const memoryRinexCache = new Map<string, File>();
const memorySp3Cache = new Map<string, File>();
const memoryClkCache = new Map<string, File>();
const memoryAtxCache = new Map<string, File>();

export interface StoredRinexFile {
  name: string;
  size: number;
  lastModified: number;
  isOpfs: boolean;
}

interface StoredDbRecord {
  key: string; // `${folder}/${name}`
  folder: string;
  name: string;
  blob: Blob;
  size: number;
  lastModified: number;
}

// ============================================================================
// IndexedDB Engine (Universal Persistence across all Browsers & Iframes)
// ============================================================================

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function getDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = (e.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('folder', 'folder', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = (err) => {
        console.warn('IndexedDB open error:', err);
        resolve(null);
      };
    } catch (err) {
      console.warn('IndexedDB initialization failed:', err);
      resolve(null);
    }
  });

  return dbPromise;
}

async function idbSaveFile(folder: string, file: File): Promise<void> {
  const db = await getDatabase();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredDbRecord = {
        key: `${folder}/${file.name}`,
        folder,
        name: file.name,
        blob: file,
        size: file.size,
        lastModified: file.lastModified || Date.now(),
      };
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbLoadFile(folder: string, name: string): Promise<File | null> {
  const db = await getDatabase();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(`${folder}/${name}`);
      req.onsuccess = () => {
        const record = req.result as StoredDbRecord | undefined;
        if (record && record.blob) {
          const file = new File([record.blob], record.name, {
            type: record.blob.type || 'application/octet-stream',
            lastModified: record.lastModified,
          });
          resolve(file);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbListFiles(folder: string): Promise<Array<{ name: string; size: number; lastModified: number }>> {
  const db = await getDatabase();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('folder');
      const req = index.getAll(IDBKeyRange.only(folder));
      req.onsuccess = () => {
        const records = (req.result as StoredDbRecord[]) || [];
        resolve(
          records.map((r) => ({
            name: r.name,
            size: r.size,
            lastModified: r.lastModified,
          }))
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbDeleteFile(folder: string, name: string): Promise<void> {
  const db = await getDatabase();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(`${folder}/${name}`);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearFolder(folder: string): Promise<void> {
  const db = await getDatabase();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('folder');
      const req = index.openCursor(IDBKeyRange.only(folder));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ============================================================================
// OPFS Engine (Fast stream-based local disk storage when available)
// ============================================================================

export function isOpfsSupported(): boolean {
  return typeof navigator !== 'undefined' &&
    !!navigator.storage &&
    typeof navigator.storage.getDirectory === 'function';
}

async function getNamedOpfsDirectory(dirName: string): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(dirName, { create: true });
  } catch (err) {
    // Expected in cross-origin / restrictive iframe contexts
    return null;
  }
}

async function opfsSaveFile(dirName: string, file: File): Promise<boolean> {
  const dir = await getNamedOpfsDirectory(dirName);
  if (!dir) return false;
  try {
    const handle = await dir.getFileHandle(file.name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(file);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

async function opfsLoadFile(dirName: string, fileName: string): Promise<File | null> {
  const dir = await getNamedOpfsDirectory(dirName);
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(fileName, { create: false });
    return await handle.getFile();
  } catch {
    return null;
  }
}

async function opfsListFiles(dirName: string): Promise<Array<{ name: string; size: number; lastModified: number }>> {
  const dir = await getNamedOpfsDirectory(dirName);
  if (!dir) return [];
  const out: Array<{ name: string; size: number; lastModified: number }> = [];
  try {
    for await (const [name, handle] of (dir as any).entries()) {
      if (handle.kind === 'file') {
        const file = await (handle as FileSystemFileHandle).getFile();
        out.push({
          name,
          size: file.size,
          lastModified: file.lastModified,
        });
      }
    }
  } catch {
    // Ignore OPFS enumeration error
  }
  return out;
}

async function opfsDeleteFile(dirName: string, fileName: string): Promise<boolean> {
  const dir = await getNamedOpfsDirectory(dirName);
  if (!dir) return false;
  try {
    await dir.removeEntry(fileName);
    return true;
  } catch {
    return false;
  }
}

async function opfsClearDirectory(dirName: string): Promise<void> {
  const dir = await getNamedOpfsDirectory(dirName);
  if (!dir) return;
  try {
    for await (const [name] of (dir as any).entries()) {
      await dir.removeEntry(name);
    }
  } catch {
    // Ignore
  }
}

// ============================================================================
// Public RINEX File Storage APIs (.obs, .rnx, .nav, .XXo, .XXg, .XXn, etc.)
// ============================================================================

export async function saveRinexFileToOpfs(file: File): Promise<StoredRinexFile> {
  memoryRinexCache.set(file.name, file);

  // Write in parallel to OPFS and IndexedDB
  const opfsOk = await opfsSaveFile(RINEX_DIR_NAME, file);
  await idbSaveFile(RINEX_DIR_NAME, file);

  return {
    name: file.name,
    size: file.size,
    lastModified: file.lastModified || Date.now(),
    isOpfs: opfsOk,
  };
}

export async function loadRinexFileFromOpfs(fileName: string): Promise<File | null> {
  // 1. Hot memory cache
  const cached = memoryRinexCache.get(fileName);
  if (cached) return cached;

  // 2. OPFS disk
  const opfsFile = await opfsLoadFile(RINEX_DIR_NAME, fileName);
  if (opfsFile) {
    memoryRinexCache.set(fileName, opfsFile);
    return opfsFile;
  }

  // 3. Resilient IndexedDB
  const idbFile = await idbLoadFile(RINEX_DIR_NAME, fileName);
  if (idbFile) {
    memoryRinexCache.set(fileName, idbFile);
    return idbFile;
  }

  return null;
}

export async function listRinexFilesInOpfs(): Promise<StoredRinexFile[]> {
  const map = new Map<string, StoredRinexFile>();

  // 1. IndexedDB entries
  const idbList = await idbListFiles(RINEX_DIR_NAME);
  for (const item of idbList) {
    map.set(item.name, {
      name: item.name,
      size: item.size,
      lastModified: item.lastModified,
      isOpfs: false,
    });
  }

  // 2. OPFS entries (overlay)
  const opfsList = await opfsListFiles(RINEX_DIR_NAME);
  for (const item of opfsList) {
    map.set(item.name, {
      name: item.name,
      size: item.size,
      lastModified: item.lastModified,
      isOpfs: true,
    });
  }

  // 3. Memory cache entries (overlay)
  memoryRinexCache.forEach((file, name) => {
    if (!map.has(name)) {
      map.set(name, {
        name,
        size: file.size,
        lastModified: file.lastModified || Date.now(),
        isOpfs: false,
      });
    }
  });

  return Array.from(map.values());
}

export async function deleteRinexFileFromOpfs(fileName: string): Promise<boolean> {
  memoryRinexCache.delete(fileName);
  await opfsDeleteFile(RINEX_DIR_NAME, fileName);
  await idbDeleteFile(RINEX_DIR_NAME, fileName);
  return true;
}

export async function clearOpfsRinexDirectory(): Promise<void> {
  memoryRinexCache.clear();
  await opfsClearDirectory(RINEX_DIR_NAME);
  await idbClearFolder(RINEX_DIR_NAME);
}

export function getCachedFilesRecord(): Record<string, File> {
  const out: Record<string, File> = {};
  memoryRinexCache.forEach((file, name) => {
    out[name] = file;
  });
  return out;
}

// ============================================================================
// Public IGS Precise Orbit Storage APIs (.SP3 / .sp3)
// ============================================================================

export async function saveSp3FileToOpfs(file: File): Promise<void> {
  memorySp3Cache.set(file.name, file);
  await opfsSaveFile(SP3_DIR_NAME, file);
  await idbSaveFile(SP3_DIR_NAME, file);
}

export async function loadSp3FileFromOpfs(fileName: string): Promise<File | null> {
  const cached = memorySp3Cache.get(fileName);
  if (cached) return cached;

  const opfsFile = await opfsLoadFile(SP3_DIR_NAME, fileName);
  if (opfsFile) {
    memorySp3Cache.set(fileName, opfsFile);
    return opfsFile;
  }

  const idbFile = await idbLoadFile(SP3_DIR_NAME, fileName);
  if (idbFile) {
    memorySp3Cache.set(fileName, idbFile);
    return idbFile;
  }

  return null;
}

export async function listSp3FilesInOpfs(): Promise<string[]> {
  const names = new Set<string>(memorySp3Cache.keys());
  const idbList = await idbListFiles(SP3_DIR_NAME);
  idbList.forEach((r) => names.add(r.name));
  const opfsList = await opfsListFiles(SP3_DIR_NAME);
  opfsList.forEach((r) => names.add(r.name));
  return Array.from(names);
}

export async function deleteSp3FileFromOpfs(fileName: string): Promise<boolean> {
  memorySp3Cache.delete(fileName);
  const removedOpfs = await opfsDeleteFile(SP3_DIR_NAME, fileName);
  await idbDeleteFile(SP3_DIR_NAME, fileName);
  return removedOpfs;
}

// ============================================================================
// Public IGS Satellite Clock Storage APIs (.CLK / .clk)
// ============================================================================

export async function saveClkFileToOpfs(file: File): Promise<void> {
  memoryClkCache.set(file.name, file);
  await opfsSaveFile(CLK_DIR_NAME, file);
  await idbSaveFile(CLK_DIR_NAME, file);
}

export async function loadClkFileFromOpfs(fileName: string): Promise<File | null> {
  const cached = memoryClkCache.get(fileName);
  if (cached) return cached;

  const opfsFile = await opfsLoadFile(CLK_DIR_NAME, fileName);
  if (opfsFile) {
    memoryClkCache.set(fileName, opfsFile);
    return opfsFile;
  }

  const idbFile = await idbLoadFile(CLK_DIR_NAME, fileName);
  if (idbFile) {
    memoryClkCache.set(fileName, idbFile);
    return idbFile;
  }

  return null;
}

export async function listClkFilesInOpfs(): Promise<string[]> {
  const names = new Set<string>(memoryClkCache.keys());
  const idbList = await idbListFiles(CLK_DIR_NAME);
  idbList.forEach((r) => names.add(r.name));
  const opfsList = await opfsListFiles(CLK_DIR_NAME);
  opfsList.forEach((r) => names.add(r.name));
  return Array.from(names);
}

export async function deleteClkFileFromOpfs(fileName: string): Promise<boolean> {
  memoryClkCache.delete(fileName);
  const removedOpfs = await opfsDeleteFile(CLK_DIR_NAME, fileName);
  await idbDeleteFile(CLK_DIR_NAME, fileName);
  return removedOpfs;
}

// ============================================================================
// Public ANTEX Antenna Calibration Storage APIs (.ATX / .atx)
// ============================================================================

export async function saveAtxFileToOpfs(file: File): Promise<void> {
  memoryAtxCache.set(file.name, file);
  await opfsSaveFile(ATX_DIR_NAME, file);
  await idbSaveFile(ATX_DIR_NAME, file);
}

export async function loadAtxFileFromOpfs(fileName: string): Promise<File | null> {
  const cached = memoryAtxCache.get(fileName);
  if (cached) return cached;

  const opfsFile = await opfsLoadFile(ATX_DIR_NAME, fileName);
  if (opfsFile) {
    memoryAtxCache.set(fileName, opfsFile);
    return opfsFile;
  }

  const idbFile = await idbLoadFile(ATX_DIR_NAME, fileName);
  if (idbFile) {
    memoryAtxCache.set(fileName, idbFile);
    return idbFile;
  }

  return null;
}

export async function listAtxFilesInOpfs(): Promise<string[]> {
  const names = new Set<string>(memoryAtxCache.keys());
  const idbList = await idbListFiles(ATX_DIR_NAME);
  idbList.forEach((r) => names.add(r.name));
  const opfsList = await opfsListFiles(ATX_DIR_NAME);
  opfsList.forEach((r) => names.add(r.name));
  return Array.from(names).filter((n) => n !== '__rtklib_merged.atx');
}
