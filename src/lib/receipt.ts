// Reminder receipts (15 Dec 2026, v1.4.0), used by the service worker.

/** Tells the farm system a reminder arrived (v1.4.0), with the one-time code it came with. Works signed out; never blocks the reminder. */
export async function sendReceipt(sid: unknown, tok: unknown, post: typeof fetch = fetch): Promise<boolean> {
  if (typeof sid !== 'number' || typeof tok !== 'string') return false;
  try {
    const r = await post('/api/gateway?r=push-receipt', {
      method: 'POST', credentials: 'omit', keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-DPV': '1' },
      body: JSON.stringify({ receipt: { sid, tok } }),
    });
    return r.ok;
  } catch { return false; }
}
