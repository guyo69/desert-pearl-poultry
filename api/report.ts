// The monthly workbook as a file, for the scheduled report email (14 Dec 2026).
//
// GET /api/report?m=YYYY-MM&exp=<unix seconds>&sig=<hex>
// The link comes from report_link(month) in the database (console or scheduled task only), signed with the
// gateway secret and good for a few hours (48 at most). Resend fetches it to attach the file. The figures
// come from the report-data edge function; the file is built by the same code as the in-app download
// (src/lib/monthBook.ts), so the emailed workbook and the downloaded one are the same.
//
// Environment: SUPABASE_URL, SUPABASE_ANON_KEY, DPV_GATEWAY_SECRET (as the gateway).
import { buildMonthBook, type MonthBook } from '../src/lib/monthBook';

export const config = { runtime: 'edge' };

const MAX_HOURS = 48;
const enc = new TextEncoder();

async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** The month a link is for, if it is genuine and still in time; else null. */
export async function checkLink(secret: string, m: string | null, exp: string | null, sig: string | null, now = Date.now()): Promise<string | null> {
  if (!m || !exp || !sig || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || !/^\d{9,11}$/.test(exp) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const until = Number(exp) * 1000;
  if (until < now || until > now + MAX_HOURS * 3600_000) return null;
  return same(await hmacHex(secret, `${m}.${exp}`), sig) ? m : null;
}

const text = (status: number, body: string) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

export default async function handler(req: Request): Promise<Response> {
  const e = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const url = e.SUPABASE_URL?.replace(/\/$/, ''), anon = e.SUPABASE_ANON_KEY, secret = e.DPV_GATEWAY_SECRET;
  if (!url || !anon || !secret) return text(500, 'The server is not configured.');
  if (req.method !== 'GET') return text(405, 'Use GET.');
  const q = new URL(req.url).searchParams;
  const m = await checkLink(secret, q.get('m'), q.get('exp'), q.get('sig'));
  if (!m) return text(403, 'This link is not valid or has expired.');
  const r = await fetch(`${url}/functions/v1/report-data`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json', 'x-dpv-gateway': secret },
    body: JSON.stringify({ month: `${m}-01` }),
  });
  if (!r.ok) return text(502, 'The figures could not be read. Try again later.');
  // the same steps as the in-app download (src/views/MonthBooks.tsx downloadMonth)
  const { book, corrections, farm, kinds } = await r.json() as { book: MonthBook; corrections?: MonthBook['corrections']; farm?: MonthBook['farm']; kinds?: Record<string, string> };
  book.corrections = corrections ?? [];
  book.farm = farm ?? undefined;
  book.locations = book.locations.map((l) => ({ ...l, kind: kinds?.[l.id] }));
  const { bytes, filename } = buildMonthBook(book);
  return new Response(bytes, { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${filename.replace(/"/g, '')}"`,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
