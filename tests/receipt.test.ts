import { describe, expect, it, vi } from 'vitest';
import { sendReceipt } from '../src/lib/receipt';

describe('the service worker reports a reminder that arrived', () => {
  it('posts the send id and one-time code to the gateway, without cookies', async () => {
    const post = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    expect(await sendReceipt(7, 'f'.repeat(32), post as unknown as typeof fetch)).toBe(true);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/gateway?r=push-receipt');
    expect(init.credentials).toBe('omit');
    expect((init.headers as Record<string, string>)['X-DPV']).toBe('1');
    expect(JSON.parse(String(init.body))).toEqual({ receipt: { sid: 7, tok: 'f'.repeat(32) } });
  });
  it('does nothing for a push without a code (sent before v1.4.0)', async () => {
    const post = vi.fn();
    expect(await sendReceipt(undefined, undefined, post as unknown as typeof fetch)).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
  it('never throws when the phone is offline', async () => {
    const post = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(await sendReceipt(7, 'f'.repeat(32), post as unknown as typeof fetch)).toBe(false);
  });
});
