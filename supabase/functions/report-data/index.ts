// The monthly workbook's figures for the emailed copy (14 Dec 2026).
// Called only by the Vercel route api/report.ts, which proves itself with the gateway secret and builds
// the same .xlsx the owner downloads under Monthly workbooks. POST { month: 'YYYY-MM-01' }
//   -> { book, corrections, farm }   from _report_data (the app's rpc_month_book, rpc_corrections and
//                                     rpc_farm_report, read without a sign-in; no app role can call it)
import { adminClient, fromGateway, json, readJson, str } from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const db = adminClient();
  if (!await fromGateway(db, req)) return json({ error: 'Not found' }, 404);
  const body = await readJson(req);
  const month = str(body.month, 10);
  if (!/^\d{4}-\d{2}-01$/.test(month)) return json({ error: 'Give the month as YYYY-MM-01.' }, 400);
  const { data, error } = await db.rpc('_report_data', { p_month: month });
  if (error) {
    console.error('report-data', error.message);
    return json({ error: error.message.includes('not started') ? 'That month has not started yet.' : 'The figures could not be read.' }, error.message.includes('not started') ? 400 : 500);
  }
  return json(data);
});
