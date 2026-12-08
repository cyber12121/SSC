const isLocalhostEnv = () =>
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '0.0.0.0' ||
    window.location.hostname.endsWith('.localhost'));

export type LocalStoreBucket =
  | 'results'
  | 'bookmarks'
  | 'rca'
  | 'bank'
  | 'deleted_questions'
  | 'mistakes'
  | 'notes';

export async function readLocalBucket<T = unknown>(bucket: LocalStoreBucket): Promise<T | null> {
  if (!isLocalhostEnv()) return null;
  try {
    const res = await fetch(`/api/local-store/${bucket}`);
    if (!res.ok) return null;
    const json = await res.json();
    return (json?.data ?? null) as T | null;
  } catch {
    return null;
  }
}

export async function writeLocalBucket(bucket: LocalStoreBucket, data: unknown): Promise<void> {
  if (!isLocalhostEnv()) return;
  try {
    await fetch(`/api/local-store/${bucket}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data })
    });
  } catch {}
}

export async function patchLocalBucketKey(
  bucket: LocalStoreBucket,
  key: string,
  value: unknown
): Promise<void> {
  if (!isLocalhostEnv() || !key) return;
  try {
    await fetch(`/api/local-store/${bucket}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value })
    });
  } catch {}
}
