import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';
import { attachMurphyProgress, MurphyPage } from './murphyProgress';

export function openStandaloneReader() {
  const page = window as MurphyPage;
  let dispose: (() => void) | undefined;
  let owner: string | undefined;
  const stop = onAuthStateChanged(auth, user => {
    const nextOwner = user?.uid || 'guest';
    if (owner && owner !== nextOwner) {
      location.reload();
      return;
    }
    owner = nextOwner;
    dispose = attachMurphyProgress(page, nextOwner);
  });
  window.addEventListener('pagehide', () => { stop(); dispose?.(); }, { once: true });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}
