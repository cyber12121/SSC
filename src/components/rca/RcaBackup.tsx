import { useEffect, useState } from 'react';
import { rcaOwner, rcaSyncStatus, recoverRca, syncRcaFromFirestore } from '../../utils/rcaPersistence';

export function RcaBackup({ recovery = false }: { recovery?: boolean }) {
  const [status, setStatus] = useState(rcaSyncStatus);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const refresh = () => setStatus(rcaSyncStatus());
    refresh();
    window.addEventListener('rca-sync-status', refresh);
    return () => window.removeEventListener('rca-sync-status', refresh);
  }, []);
  async function recover() {
    setBusy(true);
    try {
      const { count, resultsUnavailable } = await recoverRca();
      setMessage((count ? 'Restored ' + count + ' earlier tag' + (count === 1 ? '.' : 's.') : 'No additional tags found.') +
        (resultsUnavailable ? ' Cloud result history could not be read.' : ''));
    } catch { setMessage('Recovery was interrupted. Try again on the original device.'); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
    <span role="status">{status}</span>
    {status.includes('retry') && <button type="button" className="font-semibold underline" onClick={() => void syncRcaFromFirestore()}>Retry sync</button>}
    {recovery && <button type="button" disabled={busy} className="font-semibold text-indigo-700 underline" onClick={recover}
      title={'Recover tags from this browser and saved results into ' + (rcaOwner() === 'guest' ? 'guest storage' : 'your signed-in account')}>
      {busy ? 'Recovering…' : 'Recover earlier tags'}
    </button>}
    {message && <span role="status">{message}</span>}
  </div>;
}
