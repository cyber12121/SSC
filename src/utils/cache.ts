const DB_NAME = 'cgl_app_cache';
const STORE_NAME = 'datasets';
const CACHE_KEY = 'subject_data_v9';

// Singleton DB connection — opened once, reused on every call
let dbPromise: Promise<IDBDatabase | null> | null = null;

const getDB = (): Promise<IDBDatabase | null> => {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof window === 'undefined') {
        return resolve(null);
      }
      let idb: IDBFactory | undefined;
      try {
        idb = window.indexedDB;
      } catch {
        // Access to indexedDB prohibited by context
        return resolve(null);
      }
      if (!idb) {
        return resolve(null);
      }
      const request = idb.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        } catch {
          resolve(null);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = (e) => {
        try {
          e.preventDefault?.();
          e.stopPropagation?.();
        } catch {}
        dbPromise = null; // allow retry on next call
        resolve(null); // Never reject — prevents "Access to storage is not allowed from this context" uncaught error
      };
      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
};

export const getCachedData = async <T>(): Promise<T | null> => {
  try {
    const db = await getDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(CACHE_KEY);
        getReq.onsuccess = () => resolve(getReq.result || null);
        getReq.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
};

export const setCachedData = async <T>(data: T): Promise<void> => {
  try {
    const db = await getDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(data, CACHE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Silently ignore — cache failure is non-fatal
  }
};

export const getIdbKey = async <T>(key: string): Promise<T | null> => {
  try {
    const db = await getDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(key);
        getReq.onsuccess = () => resolve(getReq.result || null);
        getReq.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
};

export const clearCachedData = async (): Promise<void> => {
  try {
    const db = await getDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(CACHE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Silently ignore
  }
};

export const setIdbKey = async <T>(key: string, data: T): Promise<void> => {
  try {
    const db = await getDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(data, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Silently ignore
  }
};

/**
 * Clears old monolithic subject dataset blobs from IndexedDB to reclaim 15-20+ MB.
 */
export const purgeBloatedIdbSubjectData = async (): Promise<void> => {
  try {
    const db = await getDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete('subject_data_v7');
        store.delete('subject_data_v6');
        store.delete('subject_data_v5');
        store.delete(CACHE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {}
};





export async function getIdbKeys(prefix: string): Promise<string[]> {
  const db = await getDB();
  if (!db) return [];
  return new Promise(resolve => {
    try {
      const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).getAllKeys();
      request.onsuccess = () => resolve(request.result.filter((k): k is string => typeof k === 'string' && k.startsWith(prefix)));
      request.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}
