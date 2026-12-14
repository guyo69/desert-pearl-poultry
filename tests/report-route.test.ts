// The emailed workbook route (14 Dec 2026): only a genuine, unexpired link gets a file, and the file is the
// same workbook the app builds.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { createHmac } from 'node:crypto';
import handler, { checkLink } from '../api/report';

const SECRET = 'gw-secret';
const sign = (m: string, exp: number, key = SECRET) => createHmac('sha256', key).update(`${m}.${exp}`).digest('hex');
const now = Date.now(), exp = Math.floor(now / 1000) + 3600;

describe('the signed link', () => {
  it('opens only for the right month, key and time', async () => {
    expect(await checkLink(SECRET, '2026-12', String(exp), sign('2026-12', exp))).toBe('2026-12');
    expect(await checkLink(SECRET, '2026-11', String(exp), sign('2026-12', exp))).toBeNull();
    expect(await checkLink(SECRET, '2026-12', String(exp), sign('2026-12', exp, 'other'))).toBeNull();
    const old = Math.floor(now / 1000) - 10;
    expect(await checkLink(SECRET, '2026-12', String(old), sign('2026-12', old))).toBeNull();
    const far = Math.floor(now / 1000) + 49 * 3600;
    expect(await checkLink(SECRET, '2026-12', String(far), sign('2026-12', far))).toBeNull();
    expect(await checkLink(SECRET, '2026-13', String(exp), sign('2026-13', exp))).toBeNull();
    expect(await checkLink(SECRET, null, null, null)).toBeNull();
  });
});

describe('the route', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co'; process.env.SUPABASE_ANON_KEY = 'anon'; process.env.DPV_GATEWAY_SECRET = SECRET;
    calls.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refuses a bad link without reading anything', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}'); });
    const r = await handler(new Request(`https://x.app/api/report?m=2026-12&exp=${exp}&sig=${'0'.repeat(64)}`));
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('builds the workbook from the server figures, proving itself with the gateway secret', async () => {
    const F = JSON.parse(fs.readFileSync(new URL('./fixtures/owner.json', import.meta.url), 'utf8'));
    const book = F.month_book ?? { month: '2026-12-01', from: '2026-12-01', to: '2026-12-01', today: '2026-12-01', first_month: '2026-11-01', generated_at: '2026-12-01T10:00:00Z', tray: 30,
      locations: [{ id: 'FARM', name: 'Central Farm', short: 'Farm' }, { id: 'VAN', name: 'Mobile Van Unit', short: 'Van' }], rows: [] };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ book, corrections: [], farm: null, kinds: { FARM: 'farm', VAN: 'van' } })); });
    const r = await handler(new Request(`https://x.app/api/report?m=2026-12&exp=${exp}&sig=${sign('2026-12', exp)}`));
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/spreadsheetml/);
    expect(r.headers.get('content-disposition')).toMatch(/attachment; filename=".+\.xlsx"/);
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);          // a zip, as every .xlsx is
    expect(calls[0].url).toBe('https://proj.supabase.co/functions/v1/report-data');
    expect((calls[0].init.headers as Record<string, string>)['x-dpv-gateway']).toBe(SECRET);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ month: '2026-12-01' });
  });
});
