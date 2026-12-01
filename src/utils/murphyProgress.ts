import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { safeStorage } from './safeStorage';

type Values = Record<string, string | number | boolean>;
export interface MurphyPage extends Window {
  applyMurphyCatalogue?: (done: number[], last: number, streak: number) => void;
  applyMurphyUnit?: (answers: Values) => { count: number; total: number; complete: boolean };
  continueMurphyPractice?: () => void;
  murphyEarlyEdits?: Values;
  bufferMurphyEdit?: EventListener;
}

function stored(key: string): Values {
  try { return JSON.parse(safeStorage.getItem(key) || '{}') || {}; }
  catch { return {}; }
}

function readLegacy() {
  let done: number[] = [];
  try {
    const list = JSON.parse(safeStorage.getItem('egiu_done_units') || '[]');
    if (Array.isArray(list)) done = list.filter(n => Number.isInteger(n) && n >= 1 && n <= 145);
  } catch {}
  const last = Number(safeStorage.getItem('egiu_last_unit'));
  const values: Values = {};
  done.forEach(n => { values['done' + n] = true; });
  if (last >= 1 && last <= 145) values['visit' + last] = 1;
  const day = safeStorage.getItem('egiu_last_day');
  const date = new Date(day || '');
  const streak = Math.min(3650, Number(safeStorage.getItem('egiu_streak')) || 0);
  if (Number.isFinite(date.getTime())) {
    for (let i = 0; i < streak; i++) {
      values['day' + date.toISOString().slice(0, 10)] = true;
      date.setUTCDate(date.getUTCDate() - 1);
    }
  }
  return values;
}

export function attachMurphyProgress(page: MurphyPage, owner: string) {
  const document = page.document;
  const unit = Number(document.body.dataset.unit) || 0;
  const unitId = 'unit' + unit;
  const cloud = owner !== 'guest';
  const prefix = 'cgl_murphy_' + encodeURIComponent(owner) + ':';
  const pendingPrefix = prefix + 'pending:';
  const cacheKey = (id: string) => prefix + 'saved:' + id;
  const visible = unit ? ['course', unitId] : ['course'];
  const listeners: (() => void)[] = [];
  const ready = new Set<string>();
  const inFlight = new Set<string>();
  const failed = new Set<string>();
  let closed = false;
  let deviceStorageAvailable = true;
  let timer: ReturnType<typeof setTimeout>;
  const bar = document.createElement('div');
  bar.className = 'murphy-save-bar';
  const info = document.createElement('strong');
  const status = document.createElement('span');
  const resume = document.createElement('button');
  resume.textContent = 'Continue practice';
  resume.hidden = !unit;
  resume.onclick = () => page.continueMurphyPractice?.();
  status.setAttribute('role', 'status');
  const retry = document.createElement('button');
  retry.textContent = 'Retry sync';
  retry.onclick = reconnect;
  const legacy = readLegacy();
  const importButton = document.createElement('button');
  importButton.textContent = 'Import earlier device progress';
  bar.append(info, status, retry, importButton);
  bar.append(resume);
  (document.querySelector('main') || document.body).prepend(bar);
  const allPending = () => safeStorage.getAllKeys().filter(k => k.startsWith(pendingPrefix));
  function view(id: string) {
    return { ...stored(cacheKey(id)), ...stored(pendingPrefix + id) };
  }
  function queue(id: string, patch: Values) {
    if (!Object.keys(patch).length) return;
    const key = cloud ? pendingPrefix + id : cacheKey(id);
    const encoded = JSON.stringify({ ...stored(key), ...patch });
    safeStorage.setItem(key, encoded);
    try { if (window.localStorage.getItem(key) !== encoded) deviceStorageAvailable = false; }
    catch { deviceStorageAvailable = false; }
    if (cloud) {
      clearTimeout(timer);
      timer = setTimeout(flush, 450);
    }
  }
  function render() {
    if (closed) return;
    const course = view('course');
    const today = new Date().toISOString().slice(0, 10);
    if (unit && page.applyMurphyUnit) {
      const result = page.applyMurphyUnit(view(unitId));
      info.textContent = result.count + ' of ' + result.total + ' exercises passed';
      resume.hidden = result.complete;
      if (result.complete && !course['done' + unit]) queue('course', { ['done' + unit]: true });
    } else {
      const done: number[] = [];
      let last = 0;
      let latest = 0;
      for (let n = 1; n <= 145; n++) {
        if (course['done' + n]) done.push(n);
        const visit = Number(course['visit' + n] || 0);
        if (visit > latest) { latest = visit; last = n; }
      }
      let streak = 0;
      const date = new Date(today);
      while (course['day' + date.toISOString().slice(0, 10)]) {
        streak++;
        date.setUTCDate(date.getUTCDate() - 1);
      }
      page.applyMurphyCatalogue?.(done, last, streak);
      info.textContent = 'Book progress';
    }
    retry.hidden = failed.size === 0;
    importButton.hidden = !Object.keys(legacy).length || Boolean(safeStorage.getItem('egiu_imported_by')) || (!cloud && Boolean(course.legacyImported));
    let message = deviceStorageAvailable ? 'Guest · saved on this device' : 'Guest · saved for this session only';
    if (cloud) {
      if (failed.size) message = deviceStorageAvailable ? 'Cloud sync failed · changes kept on this device' : 'Cloud sync failed · keep this session open';
      else if (!navigator.onLine) message = 'Offline · waiting to sync';
      else if (allPending().length || inFlight.size) message = 'Saving to cloud…';
      else message = ready.size === visible.length ? 'Saved to cloud' : 'Connecting to cloud…';
    }
    if (status.textContent !== message) status.textContent = message;
  }
  importButton.onclick = () => {
    const existing = view('course');
    const additions = Object.fromEntries(Object.entries(legacy).filter(([key]) => !existing[key]));
    queue('course', { ...additions, legacyImported: true });
    if (cloud) safeStorage.setItem('egiu_imported_by', owner);
    render();
  };
  function flush() {
    if (!cloud || auth.currentUser?.uid !== owner) return;
    for (const key of allPending()) {
      const id = key.slice(pendingPrefix.length);
      if (inFlight.has(id) || failed.has(id)) continue;
      const patch = stored(key);
      inFlight.add(id);
      setDoc(doc(db, 'users', owner, 'murphyProgress', id), patch, { merge: true }).then(() => {
        safeStorage.setItem(cacheKey(id), JSON.stringify({ ...stored(cacheKey(id)), ...patch }));
        const remaining = stored(key);
        for (const field of Object.keys(patch)) {
          if (remaining[field] === patch[field]) delete remaining[field];
        }
        if (Object.keys(remaining).length) safeStorage.setItem(key, JSON.stringify(remaining));
        else safeStorage.removeItem(key);
      }).catch(() => failed.add(id)).finally(() => {
        inFlight.delete(id);
        render();
        flush();
      });
    }
  }
  function reconnect() {
    listeners.splice(0).forEach(stop => stop());
    failed.clear();
    ready.clear();
    if (cloud) for (const id of visible) {
      const ref = doc(db, 'users', owner, 'murphyProgress', id);
      listeners.push(onSnapshot(ref, { includeMetadataChanges: true }, snap => {
        if (closed) return;
        if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
          safeStorage.setItem(cacheKey(id), JSON.stringify(snap.data() || {}));
          ready.add(id);
        }
        render();
      }, () => { failed.add(id); render(); }));
    }
    flush();
    render();
  }
  function edit(event: Event) {
    if (unit) queue(unitId, (event as CustomEvent<Values>).detail);
    render();
  }
  function storage(event: StorageEvent) {
    if (event.key?.startsWith(prefix)) render();
  }
  const today = new Date().toISOString().slice(0, 10);
  const visit: Values = {};
  if (!view('course')['day' + today]) visit['day' + today] = true;
  if (unit) visit['visit' + unit] = Date.now();
  queue('course', visit);
  if (page.bufferMurphyEdit) page.removeEventListener('murphy-edit', page.bufferMurphyEdit);
  if (unit && page.murphyEarlyEdits) queue(unitId, page.murphyEarlyEdits);
  page.addEventListener('murphy-edit', edit);
  window.addEventListener('online', reconnect);
  window.addEventListener('offline', render);
  window.addEventListener('storage', storage);
  reconnect();
  function dispose() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    flush();
    listeners.splice(0).forEach(stop => stop());
    page.removeEventListener('murphy-edit', edit);
    window.removeEventListener('online', reconnect);
    window.removeEventListener('offline', render);
    window.removeEventListener('storage', storage);
    page.removeEventListener('pagehide', dispose);
    bar.remove();
  }
  page.addEventListener('pagehide', dispose);
  return dispose;
}
