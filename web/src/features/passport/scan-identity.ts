export async function scanStorageKey(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  const digestText = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return 'honey.pending-scan.v1:' + digestText;
}

export function pendingScan(key: string, fallback?: string): string {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored && /^[0-9a-f-]{36}$/.test(stored)) return stored;
  } catch { /* The mounted view still preserves the retry ID. */ }
  const id = fallback ?? crypto.randomUUID();
  try { sessionStorage.setItem(key, id); } catch { /* Storage may be unavailable. */ }
  return id;
}

export function completeScan(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
}
