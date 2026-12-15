// Phone notifications (Web Push).
//   GET                -> { public_key } for the app to subscribe with
//   POST { id }        -> sends notification <id> to every subscribed phone of the people it is addressed to.
//                         Only from the database trigger (x-dpv-trigger secret).
//   POST { receipt }   -> the phone says a push arrived: { sid, tok } (v1.4.0). Only through the gateway.
// Every send is recorded in push_sends with the hash of a one-time code that travels in the push.
// It sends each notification once, and only within 5 minutes of it being created.
// GET returns the public VAPID key (public by design) and is fetched through the gateway.
import webpush from 'npm:web-push@3.6.7';
import { adminClient, fromGateway, json, projectUrl, readJson, safeEqual, secret } from '../_shared/util.ts';
import { newCode, readReceipt, sha256Hex } from '../_shared/reminders.ts';

async function vapid(db: ReturnType<typeof adminClient>) {
  let made: { publicKey: string; privateKey: string } | null = null;
  const gen = () => (made ??= webpush.generateVAPIDKeys());
  const publicKey = await secret(db, 'vapid_public', () => gen().publicKey);
  const privateKey = await secret(db, 'vapid_private', () => gen().privateKey);
  return { publicKey, privateKey };
}

Deno.serve(async (req) => {
  const db = adminClient();
  const keys = await vapid(db);
  if (req.method === 'GET') return json({ public_key: keys.publicKey });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const body = await readJson(req);

  // a receipt from a phone, passed on by the gateway; the answer is the same whether or not it matched
  if ('receipt' in body) {
    if (!(await fromGateway(db, req))) return json({ error: 'Not found' }, 404);
    const r = readReceipt(body.receipt);
    if (r) {
      await db.from('push_sends').update({ received_at: new Date().toISOString() })
        .eq('id', r.sid).eq('token_hash', await sha256Hex(r.tok)).is('received_at', null)
        .gt('sent_at', new Date(Date.now() - 2 * 86_400_000).toISOString());
    }
    return json({ ok: true });
  }

  if (!safeEqual(req.headers.get('x-dpv-trigger') ?? '', await secret(db, 'trigger_secret'))) return json({ error: 'Not found' }, 404);
  const { id } = body;
  if (typeof id !== 'number') return json({ error: 'id required' }, 400);

  // claim the notification so it is sent once
  const { data: n } = await db.from('notifications')
    .update({ pushed_at: new Date().toISOString() })
    .eq('id', id).is('pushed_at', null)
    .gt('created_at', new Date(Date.now() - 5 * 60000).toISOString())
    .select('*').maybeSingle();
  if (!n) return json({ skipped: true });

  const { data: people } = await db.from('staff').select('id, role, location_id').eq('active', true).in('role', n.to_roles);
  const recipients = (people ?? []).filter((p) =>
    !n.location_id || ['owner', 'manager', 'clerk'].includes(p.role) || p.location_id === n.location_id);
  if (!recipients.length) return json({ sent: 0 });

  const { data: subs } = await db.from('push_subscriptions').select('*').in('staff_id', recipients.map((r) => r.id));
  webpush.setVapidDetails(projectUrl, keys.publicKey, keys.privateKey);
  let sent = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    // the send is recorded first, so its id and one-time code can travel in the push
    const c = await newCode();
    const { data: row } = await db.from('push_sends')
      .insert({ staff_id: s.staff_id, subscription_id: s.id, notification_id: n.id, token_hash: c.hash }).select('id').maybeSingle();
    const payload = JSON.stringify({ title: n.title, body: n.body, sev: n.sev, tag: `dpv-${n.id}`, url: '/', ...(row ? { sid: row.id, tok: c.code } : {}) });
    let accepted = false, code: number | null = null;
    try {
      const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: n.sev === 'red' ? 'high' : 'normal' });
      accepted = true; code = r?.statusCode ?? 201;
      sent++;
    } catch (e) {
      code = (e as { statusCode?: number }).statusCode ?? null;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id);  // phone unsubscribed
    }
    if (row) await db.from('push_sends').update({ accepted, status_code: code }).eq('id', row.id);
  }));
  return json({ sent });
});
