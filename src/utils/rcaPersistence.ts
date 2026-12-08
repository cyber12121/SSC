import { auth, db } from '../firebase';
import { collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, where } from 'firebase/firestore';
import { getIdbKey, getIdbKeys, setIdbKey } from './cache';
import { safeStorage } from './safeStorage';
import { readLocalBucket, writeLocalBucket } from './localStore';

type Entry = Record<string, any>;
type Store = Record<string, Entry>;
type TagChange = { keys: string[]; entry: Entry };

export function rcaOwner() {
  const host = typeof location === 'undefined' ? '' : location.hostname;
  if ((['localhost', '127.0.0.1', '0.0.0.0'].includes(host) || host.endsWith('.localhost')) && safeStorage.getItem('cgl_is_guest_login') === 'true') return 'guest';
  return auth.currentUser?.uid || 'guest';
}

export const rcaCacheKey = (key: string, owner = rcaOwner()) => 'rca:' + owner + ':' + key;
const storeKey = (owner: string) => rcaCacheKey('cgl_rca_global_store', owner);
const updates = new Map<string, Promise<void>>();
const reads = new Map<string, Promise<void>>();
const states = new Map<string, string>();
const readFailures = new Set<string>();

function state(owner: string, text: string) {
  states.set(owner, text);
  if (owner === rcaOwner()) window.dispatchEvent(new Event('rca-sync-status'));
}
export function rcaSyncStatus() {
  const owner = rcaOwner();
  return owner === 'guest' ? 'Local disk · local-data/rca.json' : states.get(owner) || 'Checking cloud backup…';
}

function read(key: string): any {
  try { return JSON.parse(safeStorage.getItem(key) || '{}'); } catch { return {}; }
}
export function getGlobalRcaStore(owner = rcaOwner()): Store {
  return Object.assign(Object.create(null), read(storeKey(owner)));
}
function persist(owner: string, store: Store, syncToDisk = true) {
  safeStorage.setItem(storeKey(owner), JSON.stringify(store));
  void setIdbKey(storeKey(owner), store);
  if (syncToDisk && owner === 'guest') {
    void writeLocalBucket('rca', store);
  }
  if (owner === rcaOwner()) window.dispatchEvent(new CustomEvent('cgl_rca_updated'));
}
export function rcaKeys(id: unknown, text: unknown) {
  const norm = String(text || '').trim().toLowerCase();
  return [...new Set([String(id || ''), norm, norm.replace(/[$\\{}_\^\s.,?!;:'"()\[\]-]/g, '')].filter(Boolean))];
}
function version(entry?: Entry) {
  return Date.parse(entry?.classifiedAt || '') || 0;
}

function apply(store: Store, change: TagChange, replaceEqual = false) {
  for (const key of change.keys) {
    const old = store[key];
    if (!old || version(change.entry) > version(old) || (replaceEqual && version(change.entry) === version(old))) {
      store[key] = change.entry;
    }
  }
}

function group(store: Store, pendingOnly = false): TagChange[] {
  const groups = new Map<string, TagChange>();
  for (const [key, entry] of Object.entries(store)) {
    if (!entry || (!entry.tag && !entry.cleared) || (pendingOnly && !entry.pendingRca)) continue;
    const id = String(entry.id || entry.questionText || key);
    let change = groups.get(id);
    if (!change) {
      change = { keys: [], entry: { ...entry, id } };
      groups.set(id, change);
    }
    if (version(entry) > version(change.entry)) change.entry = { ...entry, id };
    change.keys.push(key);
  }
  return [...groups.values()];
}

export function recordRca(id: string, text: string, value?: Entry) {
  const owner = rcaOwner();
  const keys = rcaKeys(id, text);
  if (!keys.length) return;
  const store = getGlobalRcaStore(owner);
  const previous = keys.map(k => store[k]).find(v => v?.id);
  // Reuse the same cloud record when a reimport assigns a new question ID.
  const primary = String(previous?.id || keys[0]);
  if (!keys.includes(primary)) keys.push(primary);
  const timestamp = Math.max(version(value) || Date.now(), version(previous) + 1);
  const entry = { ...value, id: primary, classifiedAt: new Date(timestamp).toISOString(),
    ...(!value && { cleared: true }), pendingRca: owner !== 'guest' };
  for (const [key, old] of Object.entries(store)) {
    if (old.id === primary) store[key] = entry;
  }
  for (const key of keys) store[key] = entry;
  persist(owner, store);
  void flush(owner);
}

async function send(owner: string, change: TagChange): Promise<TagChange> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(change.entry.id));
  const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  const ref = doc(db, 'user_rca', owner, 'tags', hash);
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const other = snap.data() as TagChange | undefined;
    if (owner !== rcaOwner()) throw new Error('Account changed');
    const keys = [...new Set([...change.keys, ...(other?.keys || [])])];
    const { pendingRca, ...entry } = change.entry;
    const newest = other && version(other.entry) > version(entry) ? other.entry : entry;
    const merged = { keys, entry: newest };
    tx.set(ref, JSON.parse(JSON.stringify(merged)));
    return merged;
  });
}

function flush(owner: string): Promise<void> {
  if (owner === 'guest' || owner !== rcaOwner()) return Promise.resolve();
  const running = updates.get(owner);
  if (running) return running;
  const task = (async () => {
    while (owner === rcaOwner()) {
      const batch = group(getGlobalRcaStore(owner), true).slice(0, 16);
      if (!batch.length) break;
      state(owner, 'Backing up RCA tags…');
      const results = await Promise.allSettled(batch.map(c => send(owner, c)));
      const store = getGlobalRcaStore(owner);
      for (const result of results) {
        if (result.status === 'fulfilled') apply(store, result.value, true);
      }
      persist(owner, store);
      if (results.some(r => r.status === 'rejected')) {
        state(owner, 'RCA backup pending · retry sync');
        return;
      }
    }
    state(owner, readFailures.has(owner) ? 'Cloud backup unavailable · retry sync' : 'Cloud backup up to date');
  })();
  updates.set(owner, task);
  return task.finally(() => updates.delete(owner));
}

export function syncRcaFromFirestore(): Promise<void> {
  const owner = rcaOwner();
  const running = reads.get(owner);
  if (running) return running;
  const task = (async () => {
    try {
      const [disk, localDisk] = await Promise.all([
        getIdbKey<Store>(storeKey(owner)),
        owner === 'guest' ? readLocalBucket<Store>('rca') : Promise.resolve(null)
      ]);
      const store = getGlobalRcaStore(owner);
      if (disk) {
        for (const change of group(disk)) apply(store, change);
      }
      if (localDisk && typeof localDisk === 'object') {
        for (const change of group(localDisk)) apply(store, change);
      }
      if (disk || localDisk) {
        persist(owner, store, false);
      }
      if (owner === 'guest' || owner !== rcaOwner()) return;
      state(owner, 'Checking cloud backup…');
      const [legacy, tags] = await Promise.all([
        getDocFromServer(doc(db, 'user_rca', owner)),
        getDocsFromServer(collection(db, 'user_rca', owner, 'tags'))
      ]);
      if (owner !== rcaOwner()) return;
      const current = getGlobalRcaStore(owner);
      for (const change of group(legacy.data()?.store || {})) apply(current, change);
      for (const snap of tags.docs) {
        const change = snap.data() as TagChange;
        if (change.entry && Array.isArray(change.keys)) apply(current, change, true);
      }
      persist(owner, current);
      readFailures.delete(owner);
      await flush(owner);
    } catch {
      readFailures.add(owner);
      state(owner, 'Cloud backup unavailable · retry sync');
    }
  })();
  reads.set(owner, task);
  return task.finally(() => reads.delete(owner));
}

// Earlier releases stored tags without account IDs. Import those copies only when
// the user selects recovery on the device where the classifications were made.
export async function recoverRca(): Promise<{count: number; resultsUnavailable: boolean}> {
  const owner = rcaOwner();
  const found: Store = Object.create(null);
  function collectResult(result: any, resultId: string, questions: any[]) {
    const byIndex = read('cgl_rca_' + resultId);
    questions.forEach((detail, index) => {
      const q = typeof detail.question === 'object' ? detail.question : detail;
      if (!q) return;
      const keys = rcaKeys(q.id || resultId + '_' + (index + 1), q.question || q.questionText);
      const candidates = [detail.rca, q.rca, q.rcaClassification, result.rcaMap?.[index], byIndex?.[index]];
      for (const rca of candidates) {
        if (!['A','S','C','T','G'].includes(rca?.tag)) continue;
        apply(found, {keys, entry:{...rca, id:keys[0], questionText:q.question || q.questionText, subject:q.subject || result.subject, mockId:resultId}});
      }
    });
  }
  const legacyKey = 'cgl_rca_global_store';
  for (const source of [read(legacyKey), await getIdbKey<Store>(legacyKey)]) {
    for (const change of group(source || {})) apply(found, change);
  }
  const mockPrefix = 'cgl_mock_questions_';
  const mockKeys = new Set([...safeStorage.getAllKeys(), ...await getIdbKeys(mockPrefix)]);
  for (const key of mockKeys) {
    if (!key.startsWith(mockPrefix)) continue;
    for (const questions of [read(key), await getIdbKey<any[]>(key)]) {
      if (Array.isArray(questions)) collectResult({}, key.slice(mockPrefix.length), questions);
    }
  }
  // An old attempt can retain its per-question tag indices after the cached mock was evicted.
  const bundledMocks = import.meta.glob('../data/mock_questions/*.json');
  for (const [path, load] of Object.entries(bundledMocks)) {
    const id = path.split('/').pop()!.replace(/\.json$/, '');
    if (!safeStorage.getItem('cgl_rca_' + id)) continue;
    const module = await load() as { default: any };
    const list = module.default?.questions || module.default?.data || module.default;
    if (Array.isArray(list)) collectResult({}, id, list);
  }
  let resultsUnavailable = false;
  const resultLists = [read('cgl_user_results_cache_' + owner), read('offline_results_' + owner)];
  if (owner === 'guest') resultLists.push(read('guest_results'));
  else {
    try {
      const history = await getDocsFromServer(query(collection(db, 'results'), where('userId', '==', owner)));
      resultLists.push(history.docs.map(s => ({...s.data(), id:s.id})));
    } catch { resultsUnavailable = true; }
  }
  for (const list of resultLists) {
    if (Array.isArray(list)) for (const result of list) {
      if (result?.id && Array.isArray(result.questionDetails)) collectResult(result, result.id, result.questionDetails);
    }
  }
  if (owner !== rcaOwner()) throw new Error('Account changed');
  await syncRcaFromFirestore();
  if (owner !== rcaOwner()) throw new Error('Account changed');
  const store = getGlobalRcaStore(owner);
  let count = 0;
  for (const change of group(found)) {
    const existing = change.keys.map(key => store[key]).filter(Boolean);
    if (existing.some(entry => entry.cleared || version(entry) >= version(change.entry))) continue;
    change.entry.pendingRca = owner !== 'guest';
    // Undated legacy tags should yield to any timestamped cloud edit.
    apply(store, change);
    count++;
  }
  if (count) { persist(owner, store); void flush(owner); }
  return {count, resultsUnavailable};
}
