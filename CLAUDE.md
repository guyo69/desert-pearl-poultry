# Desert Pearl Poultry Manager

A live production web app (installable on phones) for Desert Pearl Ventures, which trades as Tuala Farm Fresh Eggs. It covers farm production, feed, water and medicine, egg collection, van dispatch, outlet stock and sales, money, reports and reminders. Real staff use it every day, so treat every change as a production change.

## Where things live

- **GitHub:** `guyo69/desert-pearl-poultry`. `main` deploys to production on Vercel automatically. Any other branch gets a preview link.
- **Vercel:** project `desert-pearl-poultry`, team `halkano`. Production address: https://desert-pearl-poultry.vercel.app
- **Supabase:** project `aokegaxznbobbuqnwgdo`. It holds the Postgres database, the edge functions and pg_cron.
- **Front end:** `src/`. React 18, Vite and TypeScript. The screens are in `src/views/`, the forms in `src/forms/forms.tsx`, and the calculations in `src/lib/metrics.ts`.
- **Gateway:** `api/gateway.ts`, a Vercel edge function. It holds the session in HttpOnly cookies, checks for CSRF via the `X-DPV` header, and only lets through RPC names on its allowlist.
- **Database:** `supabase/migrations/`, numbered and applied in order. All writes go through SECURITY DEFINER `rpc_*` functions that start with `_require(...)`.
- **Edge functions:** `supabase/functions/`, with shared code in `_shared/`.
  - `staff-admin`: staff tools for the owner, and for the farm manager on every account except owners (no owner accounts, no making owners, not their own account); backups are owner only and no longer shown in the app.
  - `backup`, `push-notify`, `auth`.
- **Older functions:** `pin-login` and `change-pin` are from the old PIN sign-in. Never bring PIN sign-in back.

## Commands

```bash
npm ci                 # install
npm run dev            # local dev (needs .env.local; see .env.example)
npm run build          # type-check and production build
npm test               # vitest: gateway, metrics, sha256
npm run test:db        # SQL and pgTAP tests (supabase/tests/run.sh; needs a local Postgres with pgTAP)
deno test supabase/functions/tests/   # edge function unit tests
```

Before you push, run `npm test` and `npm run build`. If you touch SQL, also run the database tests. `supabase/tests/03_auth.sql` requires every `rpc_*` function to call `_require`.

## Rules for working on this repo

1. Work on a branch and check the Vercel preview before anything reaches `main`.
2. Make every database change a new numbered migration in `supabase/migrations/`. Never run ad hoc SQL against production.
3. Never change or delete existing data. Never modify existing `rpc_*` or auth functions unless it can't be avoided, and say so first.
4. Never weaken the security hardening. That covers the cookie sessions, CSRF checks, the RPC allowlist, rate limits, the password policy, optional two-step sign-in and the `revoke execute` rules.
   - Revoke `execute` on new functions from `public` and `anon`.
   - Revoke internal helpers from `authenticated` as well.
5. Secrets live in Supabase edge-function secrets or in the `app_secrets` table.
   - Never print, log or commit them, or read `app_secrets` into output.
   - For Vercel environment variables, work with names only, never values.
6. **No Claude or AI attribution anywhere in the repo.**
   - Commits: no `Co-Authored-By: Claude` and no "Generated with Claude Code" lines.
   - Pull requests: no attribution footers.
   - Commit as the repo owner.
7. Ask at most one question at a time.
8. When writing text the app shows to people: plain words, no em dashes, no exclamation marks, and never "n/a". Compare with the week before only when that week was fully entered.

## How the reporting works

- **Notifications are reminders only** (since 3 Nov 2026). `reminders(slot)` runs through pg_cron and sends each reminder at most once a day, and only when there is something to do:
  - 09:00 Nairobi (`morning`): sales points without an opening count; the van's start of day; the production clerk if the tank is not read; the inventory clerk only when stock is low or issues are unconfirmed.
  - 19:00 (`evening`): sales points not yet closed; the van if eggs are still on board; the production clerk if eggs or water are missing.
  - 21:00 (`close`): one day-close summary to the owner and farm manager.
  - `_notify` and `_notify_once` drop everything that is not kind `reminder` or `day_close`, so no event alert is sent. Live alerts still show on the app's screens.
- **`weekly_facts(from, to, role, loc)`** is the insight engine. It ranks missing entries first, then whether a fair comparison is possible, then anomalies measured against the farm's own settings. Since v1.5.0 it returns every point (the app caps the report) and scopes them by role:
  - `owner` sees everything.
  - `manager` sees farm operations, outlets and money.
  - `clerk` sees the farm only.
  - `store` (inventory clerk) gets no weekly insights yet.
  - `pos` sees its own outlet, with no cash.
- **`rpc_weekly_report()`** feeds the Report screen. It covers the last 7 days to yesterday, for the owner and the farm manager only.
- **No report email.** The weekly digest, the reminder emails and the opt-out link were repealed on 3 Nov 2026. The old `digest_log` and `nudge_log` tables are kept as history. The only email the app sends is account recovery (below). Do not bring other email back without the client asking.

## Business rules (from the client, 2 Nov 2026)

- **Owner is view-only for the day's records.** The `owner_view_only` trigger refuses any insert, update or delete by a signed-in owner on the record tables. Setup stays open to the owner: houses, staff, prices, thresholds, the medicine list, the schedule and go-live opening balances. In the UI, `canEnter(D)` hides entry buttons.
- ~~No corrections from the app.~~ Replaced on 26 Nov 2026: the farm manager corrects mistakes (below). A record is still never edited or deleted.
- **Big eggs count as Normal.** The forms no longer offer Big; older records keep their Big figures, shown inside Normal.
- **"Issue eggs" means sending eggs to another location** (a transfer the receiver confirms), one destination per entry. The older stock-out form is now "Out, no sale".
- **Credit is a payment method on a sale** (`rpc_sale_with_credit`, `sales.credit`); credit needs the customer's name and does not reach any cash account.

## Business rules (from the client, 3 Nov 2026)

- **Credit paid:** `rpc_credit_paid` records a customer paying what they owe (cash, Till or Paybill), set against their oldest credit sales first (`credit_payments`). The money reaches the account through `v_money_lines` (kind `credit_paid`). The dashboard's `credits` list feeds the "Outstanding credits" card.
- **Water drunk lowers the tank:** the tank level is the last reading less the water drunk since it (`_tank()` and the dashboard's `tank`). A new reading resets it.
- **The activity log is ordered by the day a record is for** (`activity(..., p_cursor)`), newest day first, not by when it was entered.
- **Skipped days:** the farm manager can enter feed used, water drunk, deaths and medicine for an earlier day, up to 62 days back (`rpc_farm_record_on`). The daily house sheet and shop sheet already take a date.
- **Farm manager Setup tab:** houses, prices and thresholds (`rpc_save_settings`), staff other than owners, and the monthly workbooks. The security log stays with the owner; since 2 Dec 2026 the farm manager also sets opening balances.
- **Monthly outlet workbooks (owner and farm manager):** Activity → Setup and the Report screen list one workbook per month. `rpc_month_book(month)` returns each outlet's day as entered; `src/lib/monthBook.ts` lays it out like the client's Daily Outlet Report template (yellow = entered, grey = formulas, values cached for phone previewers) and `src/lib/xlsx.ts` writes the file in the browser. The current month covers every day to yesterday, and today once an outlet has a closing count. This replaced the Backups card; the weekly JSON backup still runs on Sunday nights for disaster recovery.
- **Inventory clerk (role `store`):** runs the farm store through `rpc_store(action, p)`: feed, medicine and other supplies (`supplies`, `supply_moves`), quantities only (the farm manager records payments). Medicine is issued to a house, and feed (since 2 Dec 2026) to the production clerk, with `need_confirm`; the production clerk confirms what arrived (`rpc_confirm_issue`, `issue_confirms`); a shortfall is on record in the activity log. The production clerk does not issue feed or medicine; the daily house sheet only takes feed from the farm manager. Since 24 Nov the production clerk records feed eaten (below).
- **The van (location kind `van`) has no counts.** It loads (receives), delivers to the farm or outlets, sells, and must end the day empty (drop what is left with Deliver eggs). `completeness()` checks "eggs left on the van" instead of opening and closing counts. The driver banks or sends the cash.
- **Abdihakim Lucky Summer (`LUCKY`) is a real outlet.** Only the test records entered there before 3 Nov were removed (migration 15), with the other 3 Nov test entries. The outlet, its cash account and its attendant account stay in use.

## Business rules (from the client, 4 Nov 2026)

- **The farm mills its own layers feed** (from the inventory clerk's stock ledger). `raw_materials` holds the list and the recipe in kg per tonne of feed; the materials in use must add up to 1,000 kg. The farm's recipe is seeded: Maize 533, Wheat bran 180, Soybean 130, Sunflower cake 50, Limestone (white) 50, Chick grit 42, Macropack 15.
- **`rpc_mill(action, p, date)`** (inventory clerk and farm manager): `raw_in` (a delivery, bags or kg), `mill` (tonnes mixed: takes each material by the recipe into `raw_moves` kind `mill`, records a `mill_batches` row with the recipe used, and adds tonnes x 1,000 kg to `feed_moves` as kind `in`), `raw_count` (what was counted; the difference from the book is a `count` move). Milling is refused when any material is short, naming it.
- **`rpc_recipe_save(rows)`** (owner and farm manager) saves the list and recipe together. A change applies to the next milling; each batch keeps its own recipe.
- **Screens:** the Feed mill tab (store, manager, owner) shows what the store can mill, which material runs out first, the recipe and the mill records. Activity kinds `mill` and `raw`; feed made by milling shows as the milling, not as a feed delivery.
- **Monthly workbook:** `rpc_month_book` also returns `materials`, `ledger` (per material per day it moved: opening, purchase, used, count adjustment, tonnes), `feed` (per day: milled, bought, used by house, adjustment, eggs), `houses`, `feed_open` and `feed_bag_kg`. `monthBook.ts` adds a Store ledger tab in the clerk's layout (closing = opening + purchase - used + adjustment, each opening linked to the previous closing, month KPIs over every row) and a Feed tab.
- **Store morning reminder** also names the raw material that limits milling when the store cannot make a usual batch (the biggest in the last 30 days, else 5 tonnes).

## Changes from the client, 5 Nov 2026

- **Tabs:** Activity is the record log only. **Settings** (owner and farm manager) holds houses and flocks, staff, prices and thresholds, the monthly workbooks, opening balances, the security log (owner) and My account. An old `#setup` link opens Settings.
- **Houses and flocks** (`flocks`, `houses.breed`, `rpc_flock(action, p)`: `house_new`, `place`, `edit`, `end`) for the owner, farm manager and production clerk. One flock per house at a time; placing a new flock ends the one before. The house's current-flock fields follow its current flock, and `farm_daily2()` counts hens from the flock in the house on each day, so earlier flocks keep their history. A house with no flock on record still counts from the house list. The Houses and flocks card is on Flock health and Settings. `rpc_save_house` is used from the app only to rename a house or take it out of use.
- **Weekly report** (`src/lib/report.ts`, `src/lib/knowledge.ts`): written as a report, with no "provisional" labels. Records entered come first as a finding and in a Data coverage section; every flock is judged against the Hy-Line Brown performance standard for its age (low end of each published range, projected past 100 weeks) unless the house has a realistic target (a target of 97% or more counts as not set). The server's `weekly_facts` still supplies the numbers; the app writes the words.
- **Interface:** dropdown options use the app's colours (no white on white in dark mode), text actions (`.lnk`, `.act`) are boxed buttons, loading shows skeletons instead of spinners, and lists, tiles, buttons and tables have hover and press motion (off with reduced motion).

## Account recovery (from the client, 8 Nov 2026)

- **Recovery email:** the owner and farm manager add one under My account (`auth` actions `recovery_start`, `recovery_confirm`: a 6-digit code sent to it). The owner is asked for it after signing in until one is confirmed (`staff.recovery_email`, `recovery_verified_at`).
- **Forgot password** on the sign-in screen: `reset_request {username}` emails a 6-digit code (15 minutes, at most 3 an hour, the same answer whether or not the account exists); `reset_confirm {username, code, new_password}` checks the policy, sets the password, ends every session and lifts the sign-in lock. Two-step sign-in is still asked at the next sign-in. Both are public gateway actions with their own rate limits (`reset_request`, `reset`).
- **Break-glass:** `select issue_recovery_code('owner');` in the SQL editor returns a one-use code valid 24 hours (console only: no API role can call it; it is logged). The person uses Forgot password, I already have a code.
- Codes live in `account_codes` as salted SHA-256 hashes; five wrong tries burn a code. Email goes through Resend: edge-function secrets `RESEND_API_KEY` and `MAIL_FROM` on a verified domain (`_shared/mail.ts`).

## In-app help (from the client, 9 Nov 2026)

- **Tips on the real buttons** (`src/ui/Help.tsx` `TipHost`): one at a time, each a short line pointing at an element tagged `data-tip` (tiles get `tile:<label>`, nav buttons `tab:<key>`, step buttons `step:<label>`, plus `steps`, `gaps`, `mill`, `houses`, `today`, `findings`, `search`, `help`, `fab`). A tip shows only when its element is on screen and nothing is open on top; order follows each role's day. Seen tips are kept per person (`staff.tips_seen`, `rpc_tips(add, reset)`), so a new phone does not replay them. Help, Show me around replays the current screen's tips.
- **Help button** (top bar, every screen): How to (role tasks in daily order, each with Open it), Questions (role FAQs), Show me around, Search.
- **Search** (top bar, or Ctrl+K): screens, actions that open the form directly, and help answers, filtered by role and by `canEnter`.
- **One source:** `src/lib/help.ts` holds the tips, tasks and questions for each role (`pos`, `van`, `clerk`, `store`, `manager`, `owner`); `tests/help.test.ts` keeps tips short and every how-to linked to a real action. When a feature is added, add its tip there with a new id: only that tip shows to people who saw the rest.

## Blind counts and the interface refresh (from the client, 10 Nov 2026)

- **Blind counts:** the opening count, Close the day and Count cash show no book stock, no expected cash and nothing pre-filled. The person enters what they see; the server works out the difference and the app shows it only after saving ("The farm manager can see it"). On the Daily stock sheet the outlet attendant (`pos`) sees no book closing and no expected cash. The attendant's Today screen shows Cash counted (or Not yet), never the expected cash, and Money shows the expected total only after a count. Owner and farm manager screens are unchanged.
- **Interface:** Geist type (self-hosted latin subset, no third-party fonts, works offline), tinted neutrals with an off-black dark mode, at least 44px touch targets and 48px for field roles (`html[data-field]`, set for every role except owner and manager), a tinted pill on the current tab, sentence-case table and section labels, composed empty states and a short staggered page entry (off with reduced motion).

## Step-by-step forms and the search upgrade (from the client, 11 Nov 2026)

- **Forms one question at a time** (`src/ui/ui.tsx`): for field staff (every role except owner and manager) a form shows one question per page, with a progress bar, Back and Next, big choice buttons instead of short dropdowns, and − and + on counts (eggs, pieces, bags, birds). A Check and save page lists the answers (tap one to change it) with the form's totals, and a tick with Done (and Add another on repeatable forms) follows the save. Groups open as their condition is met. A field of type `step` keeps several questions on one page under a heading (the sale's payment page, with its running total and All cash buttons). Forms with more than 8 questions, and those marked `steps: false` (daily house sheet, daily stock sheet, recipe, opening balances, staff), stay on one page. Anyone can switch under My account, Forms; the choice is kept on the phone.
- **Search** (`src/lib/search.ts`, pure; `ui/Help.tsx` carries out the result): forms that open directly, screens, sections inside screens (go there, scroll and highlight the card; `SECTIONS` names cards by title and a test checks each still exists), the monthly workbooks as direct downloads (owner and farm manager), quick answers from today's figures (eggs, deaths, tank, feed left, what the mill can make, sales, funds; no expected cash for attendants), farm data (outlets, staff, customers who owe, houses, medicines, supplies, raw materials) and a day ("yesterday", "jana", "3 Nov", "Monday"). Matching takes parts of words, typos, plurals and synonyms in English and Kiswahili (`SYNONYMS`). Every result says what it is and where it leads. The last five searches are kept on the phone. `tests/search.test.ts` holds the golden queries (for example the owner's "workbook" must offer the download first); when search changes, keep them passing.
- **Form actions** now live in `ACTION_META` (`lib/search.ts`), with how each opens in `RUNS` (`ui/Help.tsx`).

## Working with no connection (12 Nov 2026)

- **Field staff only** (every role except owner and manager). Their everyday entries (`QUEUEABLE` in `src/lib/outbox.ts`, the same list as the server's `_queueable()`; a test keeps them equal) go through `rpc_queued(key, fn, args, made_at)`, online or not. Each entry carries a key made on the phone; `client_ops` records each key once, so a retry, a timeout or two tabs never record an entry twice. The action itself runs with its usual `_require` and checks; a refused entry keeps no key and can be fixed and sent again.
- **No connection** (or the gateway not answering, or signed out meanwhile): the entry is kept on the phone in IndexedDB (`dpv-offline`), the form shows "Saved on this phone", and the bar under the top bar says how many wait. They are sent from the page on reconnect, on return to the screen and every 20 seconds (no Background Sync, it is not on iPhones), oldest first, only by the person who made them. One the server refuses is marked with the reason for the person to try again or remove. One made on an earlier Nairobi day is held: sending it records it for today, so the person chooses, or shows it to the farm manager.
- **Figures offline:** the last dashboard is kept on the phone for field staff (at most 36 hours) so the app opens with no connection, saying when the figures are from. Sign-out removes it; entries still waiting stay for the same person's next sign-in. The owner and farm manager keep figures in memory only, as before.

## Simpler to find your way (13 Nov 2026)

- **Do this next:** each field role's home (outlet, van, production clerk, inventory clerk) opens with one big button for the first step not yet done (`NextUp` in `src/views/Journey.tsx`), or "All done for now" with anything optional still open. The inventory clerk now has steps too (`StoreSteps`).
- **Plain words on screen:** Issue eggs is now **Send eggs**, Out, no sale is **Eggs given away**, Receive is **Eggs arrived** (the van: **Eggs loaded**), Mortality is **Deaths**. The rules above keep their old names; the database and record kinds are unchanged.
- **One colour per kind of work** (`src/ui/work.ts`), on tiles and the Do this next button: blue coming in, teal going out, green selling and money in, indigo counting and readings, red losses, pink money out, orange producing, grey whole-day sheets. `Tile` takes `work` instead of a colour.
- **Bottom bar:** at most four tabs, then More, which opens the menu with every screen. The side rail on a computer is unchanged.
- **Empty screens say what to do** (`Empty` takes an icon and an optional button).
- **Search knows local names:** diseases and local words for medicines, feed, supplies and raw materials (kideri, minyoo, vitamini, alizeti, chokaa and others in `SYNONYMS`), with golden tests.

## Speed and problem notes (16 Nov 2026)

- **Screens load when first opened** (`React.lazy` in `src/App.tsx`): the start-up file went from 145 KB to 76 KB (compressed), and each role downloads only its own screens. The first screen's code is fetched while the figures load (`FIRST`), field staff get the forms in the background, and the Help panel and Search load when first opened (`ui/HelpPanels.tsx`). After a new version goes live, an old page that asks for a screen file that is gone reloads once. On a mid-range phone profile (4x slower processor, 1.6 Mbps, 150 ms) the first screen showed in about 1.25 s instead of 1.6 s; taps answered in under 70 ms.
- **Problem notes** (`src/lib/telemetry.ts`, `client_errors`, `rpc_log_client`): an error, a screen that could not open, a first screen slower than 4 s, a tap slower than 0.5 s, or figures slower than 8 s to load send a short note with the screen, the message, the time measured, the app version (`__APP_VERSION__`, the commit) and the kind of device. Never form values or figures: emails and long numbers are blanked on the phone and again in the database. At most one note of each kind per visit and 30 per person an hour.
- **App problems card** (Settings, owner and farm manager; `rpc_client_errors(days)`): the last 14 days grouped by problem, with how often, how many people and which roles, devices, the slowest time and the details to pass to Sage Design Lab.

## Days complete (17 Nov 2026)

- **A person's day** comes from the same `completeness()` check as Days with gaps (`_my_day(role, location, c)`): the production clerk has every house (eggs and water), the inventory clerk the farm's feed issued to the houses, an outlet attendant or the van driver their own place. Closed outlet days and days the van stayed in are left out, and so are days before tracking began or before the person's account existed. Read only: no reminders, no email, nothing stored.
- **This week** (field homes, under Do this next; `rpc_my_week()`): Monday to Sunday with a tick for each complete day, "2 of 3 days complete", and one line: complete days in a row, the last day something was missed, or what completes today. Hidden when offline.
- **Days completed by each person** (Alerts, owner and farm manager; `rpc_day_ranking(days)`, 7 or 14 days to yesterday): each field person, best first, a square per day, what they last missed, and their last entry from the app (`client_ops`, since 12 Nov) or last sign-in. Two people at one place share its days.

## The production clerk runs the farm counter, and feed eaten (24 Nov 2026)

- **One person, one account:** the production clerk is also the farm counter (location `FARM`). Their account has Sales and Money for the farm counter, the counter's steps (open, sales, close) in their day, and a Farm counter card on Home. `rpc_sale_with_credit`, `rpc_credit_paid` and `rpc_record_sale` gained the `clerk` role (the only change to them); `_check_loc()` keeps the production clerk to the farm. The counts, cash, expenses and sending eggs already allowed it. Counts and cash are blind for the production clerk as for attendants (`countsBlind()` in `metrics.ts`).
- **Reminders:** a trigger on `notifications` (`_farm_counter_to_clerk`) adds the production clerk to every farm counter reminder, so `reminders()` is unchanged.
- **The old Farm Counter account** (role `pos` at `FARM`) still works until the farm manager switches it off under Settings, Staff. Its records stay.
- **Feed eaten** (`feed_eaten`, `rpc_feed_eaten(rows, date, note)`, production clerk and farm manager; the farm manager can enter a skipped day): what the birds in each house ate, in bags or kg. It is not a stock move: the store's issue to a house is still what leaves the feed store. The dashboard's `feed_houses` (issued and eaten per house per day) and `feed_left` (issued since `settings.feed_eaten_from` less eaten) feed the **Feed in each house** card (grams a bird, feed left in the house). From `feed_eaten_from` on, `completeness()` expects feed eaten for every house, so it shows in Days with gaps and in each person's week. Queueable offline. Activity kind `eaten`.
- **The production clerk's day** (`_my_day`) is every house plus the farm counter.

## Fresh start (24 Nov 2026, asked for by the client)

- **The farm's own report (1 Dec 2026, replaces the 30 Nov Combined Summary):** the monthly workbook opens with the client's six tabs, laid out, styled and with formulas as in their own workbook: Combined Summary (with the clustered chart), Location Breakdown, Outlet Sales & Revenue (with the stacked chart), Cracked Pricing & Valuation, Transfers & Reconciliation, House Flock & Production. Built by `src/lib/farmReport.ts` from `rpc_farm_report(month)` (migration 32) and the month book. Days covered by the client's own sheets come from `paper_rows`, exactly as written, notes included; every other day comes from the app's records and its notes only say what the records say (never an estimated figure: cracked eggs sold inside a mixed sale have no reported value). Places use the client's names from their sheets. A house's birds carry on from the sheet's last closing count less deaths entered since. On those sheet days the outlet tabs also show the sheet's stock figures, noted "As written on the farm's sheet". Differences from their 17-23 Nov workbook, checked cell by cell: the Mobile receipts on 18 and 20 Nov (891 and 608 trays, where their formula pointed at the wrong rows and gave 0 and 340, and the totals fed by them), a stray cell (G30) left out, and their chart 2 drawn from the right rows.
- `supabase/oneoff/20261201_paper_17_23_nov.sql` (after migration 32, run once): keeps the 17-23 Nov workbook as `paper_rows`, re-enters the farm's unpaid sales of 17-20 Nov and Fedha's 56 trays of 21 Nov as sales at KSh 0 (they went in as eggs out on 30 Nov; voided, not deleted; stock unchanged), and sets `settings.farm_tray_c` to 270. `scripts/paper_rows.py` reads a client workbook into those rows.
- `supabase/oneoff/20261130_import_17_23_nov.sql`, run once in the SQL editor (not a migration): enters the client's workbook for 17-23 Nov under the farm manager account (sales imported). It refuses to run twice and stops if it would change the counts already entered from 24 Nov. Its header lists how the sheets were read and what was left out. Feed eaten was not imported: feed left in a house counts feed issued from `feed_eaten_from` but all feed eaten, so older feed eaten would take it below zero.
- `_rebase_at` (migration 31) works out "today" in Nairobi time, not by adding 3 hours, so it is right whatever the session time zone.
- `supabase/oneoff/20261124_fresh_start.sql`, run once in the SQL editor after migration 29 (not a migration): every day-to-day record table (including the October paper-book import and the staff entries of 23 and 24 Nov) and the notifications were copied into the private schema `archive_20261124`, then emptied. Days count from 25 Nov (`tracking_from`, `feed_eaten_from`), and `go_live` was cleared so the owner enters opening balances again (Settings).
- Kept: staff and sign-ins, houses, flocks, outlets, accounts, prices and thresholds, medicine and supplies lists, raw materials and recipe, the schedule, `auth_events`, `client_errors`.
- The archive is not reachable from the app or the API. To look at the old rows: `select * from archive_20261124.sales;` in the SQL editor.

## Correcting a mistake in data entry (26 Nov 2026)

- **Anyone reports** (`rpc_report_mistake(kind, id, what)`): the Mistake? button on a record in their lists, for records from their own place or that they entered. The farm manager gets a reminder. Field staff see their reports and the answer under My account (`MistakeReports mine`).
- **The farm manager corrects** (`rpc_correct(kind, id, reason, new, report)`, manager only, any day since 2 Dec 2026): from Alerts, Mistakes reported, or the Correct button on any record. The form is prefilled with what was entered; the manager enters the right figures, or Remove it, with a reason. Or answers No change (`rpc_mistake_close`).
- **Nothing is edited or deleted:** the wrong record is voided (`void_reason` "Corrected: ...") and the right one inserted for the same day and place, recorded by the farm manager. A delivery's transit losses and a cash count's variance go with it. `corrections` keeps the old and new rows, the reason, who corrected and who reported.
- **Counts stay true** (`_rebase_at`): the change in eggs moves the adjustment of the first count after the record (a record entered on its own day stands where it was entered; one entered later for an earlier day stands before that day's close). Today's counts are included. A count corrected keeps the book at it: new adjustment = old adjustment + the change in what was counted.
- **Correctable:** sales (not once a customer has paid against a credit sale), opening and closing counts and opening balances, cash counts, egg collections, deaths, water, feed eaten, damaged eggs, eggs given away or taken in, deliveries (sent and arrived), expenses and money moved, and since 2 Dec 2026 the farm store's records and credit payments (below). Flocks: Edit flock.
- **Workbook:** `rpc_month_book` already leaves voided records out, so every tab shows the corrected figures; a Corrections tab (`correctionsSheet`, from `rpc_corrections(from, to)`) lists each change, before and after, the reason and who.
- `rpc_void` (the old Correct) is unused by the app; since migration 43 no app role can run it.

## Feed to the production clerk, the farm manager's powers, starting stock (2 Dec 2026, migration 33)

- **Feed goes from the store to the production clerk**, who feeds the houses: `rpc_store('feed_issue')` takes no house (`house` 'Production clerk', `house_id` null, `need_confirm`); the production clerk confirms what arrived. Older issues that named a house keep it. The dashboard's `feed_pool` (received from the store since `feed_eaten_from`, the confirmed quantity or the issued one while waiting, less feed eaten; issued today; still to confirm) feeds **With the production clerk** on the Feed in each house card (`feedWithClerk()` in `metrics.ts`); each house shows what it ate and grams a bird. The monthly Feed tab shows these issues under "Production clerk".
- **The farm manager is trusted with every record, and every change is logged.** `rpc_correct` takes any day (no 62-day limit), opening balances, and the farm store's records: feed (`feed`), medicine (`med`), supplies (`supply`), raw materials (`raw`, not what a milling used), milling (`mill`, remove only: its materials and feed go with it), issue confirmations (`confirm`) and credit payments (`credit`, remove only). Correcting an issue voids its confirmation; the corrected issue is confirmed again. A store record changed before a later count moves that count (`_rebase_store`: the next raw material count, or the next feed or medicine adjustment), as `_rebase_at` does for eggs. Flocks are edited with Edit flock. Nothing is edited or deleted; `corrections` keeps before, after, reason, who and when, and **Changes made by the farm manager** (Alerts, owner and farm manager; `rpc_manager_changes(days)`) lists them. The farm manager also sets opening balances (`rpc_opening_balances`).
- **Starting stock:** a count whose difference is stock from before the app (records never entered) is corrected with "Stock from before the app, not a loss" (`p_new.starting`). The count keeps its figures; the difference moves from `adj_*` (the variance in every report, weekly insights and the staff member's results) to `stock_counts.base_*` with `base_note`, which `v_stock_moves` counts as its own move (kind `base`), so the stock book is unchanged. A later correction of that count keeps its starting stock; removing the count removes both. The record shows "Starting stock set by the farm manager".
- Changed for this (said to the client first): `rpc_store`, `rpc_opening_balances`, `dashboard`, `rpc_correct`, `rpc_corrections` (any day), `v_stock_moves`.

## The clerks' own tools, and the farm manager in their screens (3 Dec 2026, migration 34)

- **Bags of any size:** feed received, issued and counted are lines of bags with the kg in each bag, plus loose kg (`_bag_lines`, `feed_moves.lines`). Older entries (bags and one bag size, or kg) still work.
- **Feed store count** (`rpc_store('feed_count')`, inventory clerk and farm manager, whenever they count): the difference from the book is a feed adjustment with `feed_moves.counted`; the book follows the count. The dashboard's `feed_count` is the last count; an alert shows the owner and farm manager a difference for two days. The farm manager corrects a count by what was counted.
- **Raw materials on one form** (`rpc_raw_count(rows, note, date)`): every material counted at once; a material left empty is not counted (`values()` gives the form `$empty`).
- **Medicine goes to the production clerk** (`rpc_store('med_issue')` with no house; an older entry naming a house still issues to it). He confirms it, records what he gave each house and counts what he has (`rpc_clerk_med('give' | 'count')`, `clerk_meds`, `_clerk_med_stock`, the dashboard's `clerk_meds`, the "Medicine with the production clerk" card). Activity and corrections kind `cmed`.
- **Water meters** (`rpc_water_meter(house, reading, new_meter, note, date)`, `water_readings`): each house's meter in litres. The litres since the reading before become a water intake (`water_logs.reading_id`), so the tank, reports and days complete are unchanged. The first reading (or a new meter) starts it. `_meter_relink` keeps the intakes equal to the differences when a reading is entered for an earlier day or corrected. Activity and corrections kind `meter`; an intake from a meter is corrected through its reading. The farm manager can still enter litres with no meter.
- **Deaths** (`rpc_deaths(house, rows, date)`): one entry for a house with a line per cause.
- **Send eggs** to several places in one entry for the production clerk and the farm manager (`sendManyForm`; `rpc_dispatch_many`, or `rpc_send_eggs(from, items, note, date)` for a skipped day). Outlets and the van still send to one place.
- **The farm manager's screens:** Production clerk (`pclerk`) and Store, plus Store items, with the clerks' forms; every form has a date (up to 62 days back).
- Changed for this (said to the client first): `rpc_store`, `dashboard`, `activity`, `rpc_correct`, `_rebase_store`, `_record_table`, `_queueable`.

## Cards open, and things grow out of what was tapped (4 Dec 2026)

- **Kagundo removed:** it was a wrong location from the start of the build. It was only in the sign-in subtitle and the password word lists (`src/lib/strength.ts`, `Auth.tsx`, `supabase/functions/_shared/policy.ts`; the server's list changes when the `auth` function is next deployed).
- **Cards open their detail** (`src/views/details.tsx`, `tap()` and `Opens` in `ui/widgets.tsx`): on Overview every figure opens its breakdown (eggs by house and the last 7 days, lay rate by house, sales by sales point and how they were paid, total funds by account, water by house), Feed and Water tank open their screens, Needs attention opens Alerts, each sales point opens its day (stock, the day's eggs, payments, cash, deliveries on the way, customers who owe). Money's four account cards open cash by place or the account day by day; the Stock and Money tables' rows open the place; house rows (Alerts, the production clerk's home, Water, Flock health) open the house's week. A detail inside a detail opens too. Read only. Cards that open carry a small arrow and answer Enter.
- **Container transform** (`src/ui/motion.ts`): the last tap is kept for a moment (`startOrigins`, `takeOrigin`). A form or a detail grows out of the card or tile that opened it and closes back into it (`growFrom`, `shrinkTo`, in `UIProvider`); a screen opens out of the tab or card that led to it (`revealFrom`, in `Shell`). Off with reduced motion; with no tap to grow from, the sheet slides up as before.

## Farm sky (5 Dec 2026)

- **The background follows the farm's day in Nairobi** (`src/lib/sky.ts`, `src/ui/Sky.tsx`, chosen by the client from four directions): night until about 05:30, dawn around collection time, full day at the counters, dusk at close, night from about 19:30, blended minute by minute. The sun rises at about 06:30 and sets at about 18:45 along an arc across the right part of the sky (x 64 to 96%), so it never sits behind the screen titles on the left; the moon follows the same arc at night. Stars only in dark mode, kept to the right and to the strip behind the top bar. Nairobi time whatever the phone's time zone.
- Light mode keeps the sky light enough for dark text and dark mode dark enough for light text, at every minute (`tests/sky.test.ts` checks contrast and smoothness over the whole day).
- One fixed layer behind every signed-in screen; the sky fades into the page colour two thirds of the way down. Clouds move by transform only (nothing blurred is animated), the colours are repainted once a minute, the clouds stop when the app is in the background (`html[data-bg-paused]`) and stand still with reduced motion. Cards, tiles and figures are 90% opaque so the sky shows through softly, with no blur behind scrolling content.
- **Readability on the sky:** the title and subtitle that sit straight on the sky (`.sample`) carry a soft halo of the page colour, and the subtitle is a little darker than other muted text. Measured over the rendered sky every hour at 390 px and 1280 px: titles at least 10.4:1 (light) and 12.3:1 (dark), subtitles at least 5.2:1 and 6.7:1.
- **No eyebrows:** no small uppercase, wide-tracked label above or beside a title. Section labels, table heads and chart kickers are sentence case at normal tracking (12.5 to 13 px, weight 600), and a title names its own screen (the weekly report is just "Weekly farm report"). Keep it that way when adding screens.

## One count a day, and counts in plain words (6 Dec 2026, migration 35)

- **One stock check a day, at closing.** The day opens with yesterday's closing count. There is no opening count step, button, alert or morning reminder any more (`completeness` no longer expects it; `reminders` sends the sales points nothing in the morning). Opening counts already entered stay in the history.
- **A count reads in words** (`describe` in `src/views/common.tsx`): "Should have 868 tr · Counted 863 tr 5 pc · Short 4 tr 25 pc". Should have is what the app had (counted less the variance, starting stock included). Each grade that is off is listed underneath ("Normal: 14 tr 15 pc over · Cracked: 19 tr 10 pc short"), so two opposite differences are never hidden in one net figure. When the count before was not yesterday's closing, the row says "Since the last count on Thu 3 Dec" (`rpc_count_trail`, only the places a person may see).
- **Cash counts read the same way**: "Should have KES 437 · Counted KES 4,029 · Over KES 3,592", with the counted cash on the right. The cash book's correction (money_moves kind `variance` with a `cash_count_id`) is part of the count and is not shown as its own row in the activity log; correcting the count corrects it.
- **A different sale price is asked per tray** ("Price per tray (only if different)"): the total is the trays sold times that price. On 5 Dec a one-tray price was typed as the total of a 9-tray sale, which made the cash look KES 3,592 over. The form warns when the total is under half the list price.

## The farm owner's app (8 Dec 2026)

- **The owner is the farm's owner, not the developer.** Screens: Overview, Money, Report, Alerts, Activity, Stock and Settings. Feed, Feed mill, Water and Flock health are the farm manager's; on the owner's Overview the feed card does not open a screen and the water card opens the water detail (`src/ui/nav.ts`: a card or detail only offers a screen the person has).
- **The owner's Settings:** Staff, Prices and cash limits (egg prices, feed price per bag, the unbanked cash limit and the cash variance alert), Monthly workbooks and My account. Houses and flocks, the farm's working thresholds, opening balances, App problems and the sign-in log are not shown to the owner (the farm manager keeps houses, thresholds, opening balances and App problems; the sign-in log is in the database, `security_log`). No "Forms" choice for the owner, who does not enter records.

## A faster first screen (9 Dec 2026)
- The server answers in 0.1 to 0.8 s (Vercel and Supabase both in London); the 6 to 9 s first screen in `client_errors` was the phone's network doing two round trips one after the other (sign-in check, then the figures).
- `api.ts`: a phone that was signed in last time keeps only a flag (`dpv-signed-in` in localStorage, never figures). With it, `prefetchDashboard()` starts the figures at boot alongside `authStatus`; `firstDashboard()` hands that download to the first `reload`. The flag is cleared at sign-out and whenever the sign-in check answers anything but ready.
- Field staff (clerk, store, pos): with the flag set, the app opens on the figures kept on the phone (IndexedDB) at once while the check and the fresh figures load; a session that ended goes back to sign in. The owner and manager still keep figures in memory only.
- Parallel calls may both refresh the token in the gateway; Supabase hands the second the same new token (parent of the active one), so this is safe.
- `App.check()` shares one sign-in check among screens that all got a signed-out answer at once.
- "Figures slow to load" is not reported when the phone was put away during the download (`wasHiddenSince`), which caused the 40 to 128 s notes.

## Count saved, and Gaps (10 Dec 2026, migration 36)
- Research behind it: Nielsen Norman Group response-time limits (0.1 s, 1 s, 10 s), loader timing (show at once, hold about 250 ms so it does not flicker, then a tick held about 480 ms), toggletips (Inclusive Components, Carbon: tap to open, tap again, Esc or tap elsewhere to close; the note is read out). Direction chosen by the user: C (EasyScan: flag and keep moving) with B (Restaurant365: explained versus unexplained) inside the note.
- Every save: the button turns into a spinner ("Saving"), then a tick that draws itself ("Saved", or a clock and "Saved on this phone"), then the sheet moves on. One-page forms end with a toast with a tick; stepped forms end on the saved page. `FormSpec.onSubmit` may return a `Done` ({ title, text, node }) for a saved page with more on it.
- Counts (Close the day, Count cash, the daily stock sheet): staff see only "Count saved" (or "Cash count saved", "Day saved"). When the count is off, `SavedCountGaps` asks `rpc_count_gaps` for the latest count at the place and shows a "Gaps (i)" chip if days since the count before have no sales (or, at the farm, no egg collection). No difference figures for staff.
- Activity log: a count or cash count that is off and has gaps shows "Should have X · Counted Y" and the Gaps chip; its note gives the difference ("Short 250 tr against the book"), the days and what is missing on each, and says it is not counted as a loss. A count that is off with no gaps still says Short or Over (the unexplained part).
- `rpc_count_gaps(p_items)`: new SECURITY DEFINER function, `_require` all signed-in roles, field staff only their own place (like rpc_count_trail). Items by id, or `{k, loc}` for the latest count at a place. Window: the day after the count before at the same place up to the count's day, at most 31 days, not before `tracking_from`. Only 'eggs' (houses at the farm) and 'sales' (sales points) count as gaps. Tests: supabase/tests/26_count_gaps.sql.
- Not changed: the server notification "Stock count variance at ..." still gives the raw figure.

## Records: list and detail (10 Dec 2026)
- Chosen by the user (direction A, as banking and payment apps do it: Mastercard list and detail views, MX, eBay Playbook "one tap target per row").
- `RecordRow` is one button: icon, title, one line (a state for counts, Gaps or Short/Over, then day, time and who), amount and a chevron. Tapping opens `RecordDetail` in a sheet: the amount large, the Gaps note open, every detail line, when and who, and Correct (manager) or Report a mistake (everyone else). The Correct and Mistake? buttons are no longer on the rows.
- Help text updated ("tap it, then Report a mistake", "tap it, then Correct"). The user guide PDFs still show the old Mistake? button on the row.

## Readability pass (11 Dec 2026)
- Status colours as text use "ink" shades (`--ink-watch`, `--ink-low`, `--ink-full`, `--ink-good`, `--ink-none`): the same colour mixed with the text colour, at least 4.5:1 on white (the bright yellow was 1.5:1). Bars, dots and fills keep the bright colours; dark mode keeps them for text too. Use `ink('--f-watch')` (widgets.tsx) for inline text colours.
- The floating button (`ui/Dial.tsx`) is "+ Record" and opens each person's main jobs, most used nearest the thumb: clerk (Egg collection, Sale, Deaths, Water meter, Feed eaten), sales point (Sale, Eggs arrived when a delivery is on the way, Send eggs, Expense, Close the day), van (Sale, Eggs loaded when waiting, Deliver eggs, Drop off what is left, Expense), inventory clerk (Issue feed, Feed received, Issue medicine, Count the feed store). It shrinks to a round + while scrolling down. Tips: pos.dial, van.dial, clerk.dial, store.dial (clerk.eaten, store.count and van.sale tips removed to stay at seven).
- My account, Sign out: `.li.stack` puts the buttons under the words.
- Tables: scroll shadows on every `.tblw` show when there is more to swipe; `WideTable` (Flock health) keeps the first column fixed and says what is further right.

## Banking behind cash counts (11 Dec 2026, migration 37)
- Found in the data: no money had ever been recorded leaving any cash drawer; Rayan Fedha's cash counts were KES 25,245 short net, most likely banking not recorded.
- Before counting cash (Close the day, Count cash): `BankingCheck` asks "Banked or sent any cash since …?" with Record money moved, when the drawer holds more than cash_tol and nothing has left it (money_daily move_out) in the last 2 days. No amounts are shown (counts stay blind).
- `rpc_count_gaps` now also returns, for cash counts, `moved_out` (since the cash count before) and `last_out`. A short cash count with nothing recorded leaving shows Gaps, with "No money recorded going from the drawer to the bank, Till or Paybill since …" in the note.
- A scheduled task, "Desert Pearl data check", reads the data every 3 days (7:40 am Nairobi) and reports findings to the developer. Read-only.

## Fewer colours, three button levels (11 Dec 2026)
- Research: Apple HIG (use colour sparingly; one tint for interactive things; keep red for real warnings), Material 3 button emphasis (filled for the main action, tonal for others, outlined or text for low emphasis; one main action per screen).
- Icons: list icons (`.li .av`) and action tiles (`.tile .ic`) all use the app green on a soft green square. Colour only with meaning, via `av(...)` in widgets.tsx: good (on, done), warn (needs a look), bad (failed, removed), off (inactive). Records in the activity log are all the calm style. The "Do this next" card is always green (no more blue or purple by kind of work). Place and house colours remain in charts and location dots only. WORK_COLOR is no longer used on screens.
- Buttons: 1. filled `.btn` for the one main action of a card or screen; 2. soft green for every other action (`.btn.alt`, `.lnk`, `.li .act`, all alike); 3. `quiet` (outline) for rarely used or undoing actions (Empty and Rename on houses, Turn off two-step sign-in, No change). The orange `yolk` button is gone (Opening balances is a normal main action).
- Checked across every role on 13 Dec 2026 (contact sheets): one accent, status colours only where they mean something, location colours only on place dots and charts. The one duplicate found: the day's step list also had a filled button for the next step, repeating the "Do this next" card; step buttons are now all the soft kind, and the next step is marked by its green number.

## Shorter pages, one-row choices, money on one line (11 Dec 2026)
- Today's steps (Journey StepList): once 3 or more are done, the done ones fold into one "Done today (n)" row (aria-expanded); pending steps keep their numbers.
- RecordList takes `older` (default true). Home "Recent records" shows 5 with no Show older button (it has its own All records link). First page sizes: Records 30 all / 25 one kind, sale and money records 15, Activity log 25. Show older loads the rest.
- Seg choices stay in one row that scrolls sideways; the tapped choice scrolls into view; the edge with hidden choices fades (scroll-driven mask, none when all fit).
- Money figures in `.acc` cards never wrap: `white-space:nowrap` and a container-query font size that shrinks in a narrow card.
- Measured with a mock that respects p_limit (phone screens tall, before to after): clerk Home 4.5 to 3.7, manager Production clerk 3.5 to 3.1, Activity log 4.1 to 2.7, clerk Records 5.1 to 2.9. The earlier audit's "17 to 21 screens" came from a test mock that ignored p_limit; the live app was never that long.

## Same as yesterday (11 Dec 2026)
- Field type `fill` (`src/ui/ui.tsx`): a button that copies figures that repeat day to day into the boxes; the figures are written on the button; step by step it goes straight to the check page. Used for Feed eaten (in bags when every figure is a whole or half bag, else kg), Water drunk (one house) and the water line of the Daily house sheet. Only houses with nothing yet for that day are filled (`rpc_feed_eaten` adds, so a second entry would double). Never on egg, stock or cash counts, which stay blind.

## Fingerprint or face sign-in, passkeys (11 Dec 2026, migration 38)
- Uses the fingerprint, face or screen lock already on the phone; nothing new is scanned. One step per person per phone makes a key pair; the private key stays on the phone, the public key is in `passkeys` (service role only, RLS on, no grants to app roles).
- `auth` actions: `passkey_options` and `passkey_login` (public, gate `passkey` per IP), `passkey_add_options`, `passkey_add {auto?}`, `passkey_list`, `passkey_remove` (state ready). Library `npm:@simplewebauthn/server@13.3.3` in `_shared/passkey.ts`; browser `@simplewebauthn/browser` 13.3.0 in `src/lib/passkey.ts`.
- Challenges are HMAC-sealed tokens (`app_secrets.passkey_key`, 3 minutes, bound to purpose, person and address) and each is redeemed once (`auth_challenges_used`, id `pk:<challenge>`). The gateway sends the app's own address as `x-dpv-origin`; only `https://desert-pearl-poultry.vercel.app`, its `-halkano.vercel.app` previews, `DPV_ORIGINS` (edge secret, comma separated, for a custom domain) and `http://localhost` are accepted. Passkeys made on one address do not work on another.
- Sign-in requires user verification and counts as both steps of two-step sign-in (an `mfa_sessions` row), so the owner and manager skip the code; `must_change_password` and the 12-hour limit still apply; disabled accounts are refused. The session is made by `generateLink` (magic link, never sent) redeemed at once with `verifyOtp`, and goes into the same HttpOnly cookies. Logged as `login` ok `ok_passkey` (counts as a sign-in in the day ranking); failures as `passkey`.
- Offered once right after a password sign-in (`dpv-just-signed-in` in sessionStorage) on a phone with a usable lock: first silently (`useAutoRegister`: newer Chrome and Safari when their password manager filled the password; only that path skips user verification at creation), else a sheet (Turn it on / Not now, 30 days). My account: Fingerprint or face row, list of devices, remove. The phone remembers which person's key it holds (`dpv-pk-here`, no secrets) to lead the sign-in screen with the fingerprint button.
- The app shows none of this until `status` answers `passkeys: true`, which needs the new `auth` function deployed and the gateway sending `x-dpv-origin`. Live since 12 Dec 2026 (migration 38 applied, `auth` version 5, checked file by file against the repo); the owner added, used and removed one on an Android phone that night.
- Tested: `supabase/functions/tests/passkey_test.ts` (addresses, sealed tokens, device names) and a full add and sign-in run against Chromium's virtual authenticator (replayed challenge refused, old response with a new challenge refused, a second key on the same phone refused, no user verification refused).

## Sections in groups, gauge legend, no empty lists (12 Dec 2026)
- The farm manager's 15 sections are grouped in the menu (More) and the desktop side rail (`ROLE_GROUPS` in `App.tsx`): Today (Alerts, Overview, Report), Farm (Production clerk, Flock health, Feed, Water), Store and mill (Store, Store items, Feed mill), Eggs and money (Stock, Money), Records (Records, Activity), then Settings. The bottom bar is unchanged (first four, then More); search still lists every section; a section left out of the groups shows at the end. Other roles keep one flat list. The current section is marked in the menu.
- Gauge legend (`widgets.tsx` Gauge): name above range ("Watch" / "50–74%"), each on one line at 12 px; the band the gauge is in is bold.
- Weekly report: the records finding never says "Not entered: ." (a place with no list gets only its days; with no places it points to Days with gaps under Alerts); the Data coverage table says "Not listed" for an empty cell; Days with gaps never shows an empty "Not entered:". Test in `tests/report.test.ts`.

## Faster Next, reminders that reach staff, missed days (14 Dec 2026)
- Next in step-by-step forms (field telemetry: about 0.6 s on staff phones): the new question is painted before its box takes the focus (which brings up the phone keyboard); back to the top happens before the change, with no forced layout; `.sheet` has layout and paint containment; while a sheet is open the frosted bars under the scrim drop their blur. In a throttled headless Chrome Next already answers in 0.07 to 0.3 s and the drawing per frame fell about a quarter; the phone keyboard and phone graphics are not in that test, so judge it by `client_errors` ("Slow to answer a tap", "on Next") over the next week.
- Same as yesterday never copies water for a house with a meter (all intake since 9 Dec comes from meter readings, `water_logs.reading_id`); the house sheet's Water drunk box says to leave it empty for a metered house.
- Reminders: only the owner had phone notifications on. After a person's first save (`dpv-saved-once`), field Home shows "Get a reminder on this phone" (Turn on reminders / Not now, 14 days). My account row is "Reminders on this phone", with what arrives and when. No server change: the 19:00 evening reminder already falls just after the busiest hour for entries (production clerk 18:00 to 19:00; sales points 17:00 to 19:00), the right moment to catch what is still missing; earlier would ping people in the middle of entering.
- Missed days: under This week, each missed day this week with what is missing; a tap explains that only the owner or farm manager can enter an earlier day (`_day` refuses it for everyone else) and to pass the figures on. The week note is left out when the list shows.
- Evening lead: from 17:00 Nairobi, while two or more houses have no eggs, Do this next is "Whole day in one sheet" (eggs and deaths for every house on one page).

## Versions (from 14 Dec 2026)

- Releases are numbered `MAJOR.MINOR.PATCH` and shown as `v1.1.0`. The number lives in `package.json` `version`; `vite.config.ts` puts it in the app as `__APP_RELEASE__` (`v1.1.0`, at the foot of the menu) and `__APP_VERSION__` (`v1.1.0-ab12cd3`, the release and the commit Vercel built, sent with problem notes in `client_errors.app`; a dash, because the database keeps only letters, digits, dot, dash and underscore).
- PATCH (`v1.1.1`): fixes and small changes people barely notice. MINOR (`v1.2.0`): something new people will see or use. MAJOR (`v2.0.0`): a change in how staff work that needs retraining, or one that older phones or data cannot follow.
- Every push to `main` is a release: bump `package.json` (`npm version patch|minor|major --no-git-tag-version`), add a section at the top of `CHANGELOG.md` in plain words, commit "Release vX.Y.Z", and tag that commit with an annotated tag `vX.Y.Z`. Several commits can go in one release.
- Bundles for the owner to push are named after the release (`dpp-v1.1.1.bundle`) and carry the tag; the push command sends the branch and the tag:
  `cd /d %USERPROFILE%\Downloads\dpp-r && git fetch ..\dpp-vX.Y.Z.bundle feat/store-clerk-tools && git push origin FETCH_HEAD:main && git fetch ..\dpp-vX.Y.Z.bundle refs/tags/vX.Y.Z:refs/tags/vX.Y.Z && git push origin vX.Y.Z`
- The user guides keep their own document numbers (v1.0 to v1.2); they say which app release they describe.

## The monthly workbook by email (14 Dec 2026, v1.2.0, migration 39)
- `select report_link()` (database console or a scheduled task; no app role can run it) returns `https://desert-pearl-poultry.vercel.app/api/report?m=YYYY-MM&exp=..&sig=..`, signed with the gateway secret (HMAC-SHA256 of `m.exp`), good for 6 hours by default (`report_link(month, hours)`, at most 48). Nothing secret is in it.
- `api/report.ts` checks the link, asks the `report-data` edge function (gateway secret) for `_report_data(month)` and builds the file with `buildMonthBook`, the same steps as the in-app download (corrections, farm tabs, each place's kind). So the emailed workbook and the downloaded one are the same file.
- `_month_book_export`, `_corrections_export`, `_farm_report_export` are copies of `rpc_month_book`, `rpc_corrections`, `rpc_farm_report` less the sign-in check; only `_report_data` is callable, by the service role. When one of those rpc_* changes, change its copy in the same migration; `supabase/tests/27_report_export.sql` fails if they differ.
- The email: scheduled task "Desert Pearl workbook email" sends from `Desert Pearl <reports@studio.sagedesigns.co.ke>` (Resend, verified domain) with the workbook attached by URL (Resend fetches it) and a short plain report. Test week: daily at 20:00 Nairobi to the developer; production: Fridays at 20:00.

## Reminders, Duolingo style (15 Dec 2026, v1.3.0)

- Logic in `src/lib/nudge.ts` (tested in `tests/nudge.test.ts`), screens in `src/views/Reminders.tsx`. Per phone, in localStorage `dpv-nudge` = `{ n: times Not now, at: when }` (the old `dpv-remind-later` counts as one Not now).
- Ask on the Saved screen (`SaveAsk`, passed from App to `UIProvider`, so `ui.tsx` does not import views). Only when one tap can turn reminders on and the back-off allows. Leaving without an answer counts as Not now.
- Home card (`RemindersNudge`) for every role: field staff in their steps, the farm manager on Alerts, the owner on Overview. States: off, blocked (steps to allow), iPhone in Safari (add to Home Screen). Back-off 2, 7, 14, 30, 30 days; stops after the sixth Not now. Permission granted but no subscription: subscribe again quietly.
- Set up this phone (`SetupPhone`): Home Screen install (Chrome, not Opera), allow, battery steps by maker (model from `navigator.userAgentData`). No test reminder in the app: the client asked that testing stays out of what staff see (15 Dec 2026).

## Reminders that arrive (15 Dec 2026, v1.4.0, migration 40)

- `push_sends`: one row per reminder per phone, with the sha256 of a one-time code (`_shared/reminders.ts` `newCode`). push-notify records the row first and puts `{ sid, tok }` in the push; then `accepted` and `status_code`.
- The service worker (`src/lib/receipt.ts`) posts `{ receipt: { sid, tok } }` to the gateway route `push-receipt` (no session, no cookies), which passes only a well-formed receipt to push-notify with the gateway secret. push-notify sets `received_at` when the hash matches, within 2 days, once.
- `push_phones` via `rpc_push_state(phone, state, device, endpoint)`: each phone (random id in localStorage `dpv-phone`) reports once a day from Home. The answer says `not_reaching` (`_push_not_reaching`: the last three accepted sends to that subscription, each older than 15 minutes and sent after the phone first reported, none received); the Home card then shows the check state.
- Staff list: staff-admin `list` adds `reminders: { status, last_received }` (`reminderStatus`, same rule in TS).
- Tested: `supabase/tests/28_push_receipts.sql`, `supabase/functions/tests/reminders_test.ts`, `tests/gateway.test.ts`, `tests/receipt.test.ts`, and a Playwright run that delivers a push to the real service worker (CDP `ServiceWorker.deliverPushMessage`, Chromium with `channel: 'chromium'`; headless shell has no notifications).

## Feed buffer stops at 0 (16 Dec 2026, v1.4.1)

- `feedInfo` clamps `stock`, `level` and `stockBags` at 0 and keeps the true book in `book`. Below zero, `needsCount` is true and `gapBags` is the shortfall; no order figure or days left are shown (`feedCountNote` says why). The store count form compares with `book`. `feedHistory` clamps each day at 0.
- Live cause (16 Dec): since go-live only feed issued was recorded (2,150 kg a day), with no starting count, delivery or milling; one store count fixes it. The database texts follow the same rule since v1.5.0 (below).

## Weekly report figures (16 Dec 2026, v1.5.0, migration 42)

- **Every finding reaches the report.** `weekly_facts` no longer cuts to 5; `report.ts` drops the kinds it writes itself (completeness, baseline, lay_rate), names several places of one kind in one finding (cash counts, stock counts, deliveries on the way, unbanked cash, breakage, sales; largest first), then caps at `MAX_FINDINGS` 12 and `MAX_PER_AREA` 4. What is over the cap is listed in one last line, not dropped. Unbanked cash is reported without opening balances (no `go_live` condition), as the alerts do.
- **Feed per egg, feed cost per tray and water to feed use only the days with both entered**: from `settings.feed_eaten_from`, feed eaten per house on the house-days that also have eggs (or water); before it, feed issued per day. Server `_feed_pairs(from, to, 'eggs'|'water')`, app `feedPairs()`; `weekly_facts.feed` has `per_egg_g`, `ratio`, their `_days` and `_basis` ('eaten', 'issued', 'mixed'), and `eaten_kg`. The report and scorecard say which days were used when not all 7 (`pairDays`).
- **A day with no water entry is not a drop** (`intelligence()` needs water yesterday). Overview compares lay with the week before only when it was fully entered (`fullyEntered`), and averages water over the days entered; `weekly_facts` compares only with a week at 100%.
- **Expected lay:** `expectedFor(D, house)` in metrics.ts: the target when under 97%, else the breed guide for the flock's age; used by Flock health, the lay chart, the house sheet, Houses and flocks and `intelligence()`. `weekly_facts` raises `lay_rate` only for a realistic target (`houses[].target_set`).
- **Feed store below zero on the server:** `weekly_facts.feed` stops at 0 bags and 0%, with `needs_count`, `gap_bags` and no order or band; the finding is kind `feed_count` ("The feed store needs a count"). The store's morning reminder says the store needs a count instead of "Running low: Feed"; the production clerk's morning text says "Confirm the feed and medicine the store issues to you". `rpc_feed('use')` refuses a negative book with the same words, not a negative kg.
- **Starting count:** `feed_moves.starting`, set by the trigger `feed_count_starting` on a count that is the first ever or made while the book was below zero. Figures unchanged. Shown as "Feed store: starting count" (info alert, activity log, Store line, the count form's saved text), and in the workbook Feed tab as a note under the table; `rpc_month_book` and `_month_book_export` feed rows carry `starting` (the same one-line change in both). The Feed tab also notes the day the book went below zero.
- Migration 42 changes `dashboard`, `rpc_month_book`, `_month_book_export` and `rpc_feed` by single-line replacements in their live definitions (it stops if a line is missing) and replaces `weekly_facts` and `reminders` in full. Tests: `supabase/tests/30_weekly_report.sql`, 07 (every finding kept), `tests/report.test.ts`, `tests/metrics.test.ts`.

## Water meters in m³ (16 Dec 2026, v1.5.0, migration 41)

- **The farm's meters show cubic metres.** Readings had been taken as litres (House A 1883 on 5 Dec, 1886.5, 1894 ...), so 3.5 m³ drunk became 3.5 L. `houses.meter_unit` is `m3` (default) or `l`; `_meter_relink` makes the intake (reading less the reading before) x 1000 for `m3`, x 1 for `l`. `rpc_water_meter` keeps its signature and answer (`litres` is litres); its messages give readings in the house's unit (`_meter_text`: "The last reading for House A was 1,905 m³ on 14 Dec").
- **Migration 41 re-links every house with readings once:** readings are not changed; the old intakes are voided ("Meter readings are in cubic metres (16 Dec 2026)", by the person who took the house's latest reading) and saved again in litres. On live data (16 Dec) that is 13 intakes voided and 13 added (House A 22 L to 22,000 L, House B 24 L to 24,000 L). Running it again changes nothing.
- **The tank:** `rpc_water` refuses a reading above `settings.tank_capacity_l` with "The tank holds 12,000 L. Check the reading." `tankInfo` caps the level at 100%; when the water drunk since the last reading is as much as the reading or more, `needsReading` is true: the Tank card shows "Read the tank" (no gauge, no days left), the alert is amber "Read the tank" (`tankReadNote`), not a red 0%.
- **The Water meter form** asks "Meter reading, as shown on the meter, in m³" (suffix m³; litres for a house set to `l`) and shows the litres drunk and ml a bird a day (`meterIntake`, over the days since the last reading). Below 50 ml or above 600 ml a bird it asks "That is N ml a bird. Check the reading." with Save anyway? (No / Yes, save it), like the lower-reading question. A `note` field may take a function of the answers.
- Not changed (existing functions outside this release): `rpc_correct`'s meter messages still say "L"; `weekly_facts` and the report read the corrected intakes as they are.
- Tests: `supabase/tests/29_water_units.sql` (runs the migration file again on made-up old intakes), `tests/metrics.test.ts`, `tests/forms.test.ts`. `24_store_clerk_tools.sql` sets House A to litres for its meter checks.

## Duplicate warnings, workbook and wording (16 Dec 2026, v1.5.0, migration 43)

- **Already entered:** Egg collection, Feed eaten, the Daily house sheet and Issue feed ask "Already entered for House A on 14 Dec at 18:08: 775 kg. Save again?" when that house and day (for feed issued, that day) already has an entry. Whether there is one comes from the dashboard (`farm_daily`, `feed_houses`, `feed_daily`); the time and figure of each entry from `activity` (no new rpc), and without it (offline) the day's figure alone. Nothing is saved until the person chooses "Yes, save it again". A form also remembers what it saved, so Add another asks too. Helpers in `forms.tsx`: `Already`, `alreadyText`, `remember`.
- **Lay rate above 100%:** Egg collection and the house sheet ask "Are the figures right?" when the house's eggs for the day would be more than its hens (`layAbove`). Form notes can now follow the answers (`note.text` as a function, `bare`); the warning box is `.bank-check.warn`.
- **Workbook:** a place's day stays out of every tab until it closes the day (Outlet Sales & Revenue and Cracked Pricing now follow `dayLine` as the other tabs do), so the Summary, outlet tabs, Location Breakdown and Outlet Sales agree. Combined Summary section 1 says "Places that entered that day" and a day's closing total is blank when a place has no closing count. On the 1st the subtitle no longer names the last day of the month before. Farm-tab numbers: whole numbers `#,##0`, others `#,##0.00` (`styleFor` in `xlsx.ts`); outlet tabs note the count in trays and pieces. No em dashes in the app's own farm-tab text (the client's sheet text stays as written); empty Total cells are blank; status words "Recount", "Trays by payment do not add up to trays sold", "Money does not match".
- **Wording:** Record deaths, Difference at the count, Cash count difference, "Alert when cash is short or over by", keep it as short or over, no double minus on Money.
- **`rpc_void` turned off** (migration 43): execute revoked from public, anon, authenticated and service_role; the function is unchanged and runs only from the database console. `03_auth.sql` checks it stays revoked.

## Open items

- **Farm records of 4 and 5 Dec to check with the clerks (not changed):** no eggs sent from the farm have been entered since 21 Nov (the 43,402 short on the 5 Dec opening count); House A's collection on 4 Dec is entered twice; House B shows 2,220 cracked on 4 Dec; several farm sales on 2 to 5 Dec look like a one-tray price typed as the total.

- **Tank size:** set to 12,000 L (read full on 3 Dec 2026).
- **Lay rates:** both houses have expected lay at 100%. The report now uses the breed guide instead, and says so; set a realistic target with Edit flock. Both flocks are about 110 weeks old (placed Dec 2024 and Jan 2025 at 12 and 14 weeks); set their breed too.
- **Closed days:** outlets are set as closed on Sunday (`locations.closed_dow = '{7}'`). The client said they would confirm this.
- **Raw material opening stock:** the app's raw store starts empty. The inventory clerk should count each material once (Count the store) to bring in the ledger's closing stock. The paper ledger's 3 Nov wheat bran opening (6,390 kg) did not follow from the 29 Oct closing (1,273 kg); 5,117 kg was not recorded as a delivery.
- **Recovery email sending:** the Resend domain studio.sagedesigns.co.ke is verified and the secrets are set (9 Nov 2026). The API key was shown in a screenshot: rotate it in Resend and set the new one.
- **Later phases:** invoicing and a payment gateway are proposed, not built, and each needs its own scope agreement.
