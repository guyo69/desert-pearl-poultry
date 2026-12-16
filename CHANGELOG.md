# Changes

Desert Pearl Poultry Manager releases, newest first. Versions are `MAJOR.MINOR.PATCH`, shown as `v1.1.0` (see CLAUDE.md, Versions).

## v1.4.1 (16 Dec 2026)

- The feed buffer stops at 0% and 0 bags: a store cannot hold less than nothing. When the book has gone below zero (feed given out with no starting count or delivery recorded), the Feed card says Needs a count, shows how many bags were given out with nothing on the book, and asks for a store count instead of an order figure or days left. The same goes for the feed alert, the weekly report, search, the feed chart and the store forms. The store count still compares with the true book.

## v1.4.0 (15 Dec 2026)

Reminders that arrive (the server part of the reminders plan; migration 40, push-notify version 5, staff-admin version 10).

- Every reminder carries a one-time code. When it reaches the phone, the phone reports the code back, signed in or not, so the farm system knows which reminders arrived.
- Each phone tells the farm system, once a day, whether reminders are on, off, blocked, or need the Home Screen.
- When the last three reminders sent to a phone did not arrive, its Home card says so (Reminders are not reaching this phone) and opens Set up this phone.
- The owner's and farm manager's Staff list shows each person's reminders: on (with the last one that arrived), off, blocked, needs the Home Screen, or not arriving, with a line saying how many people reminders reach.
- Set up this phone has no test step: three checks (two on iPhone).

## v1.3.0 (15 Dec 2026)

Reminders, asked for the way Duolingo asks (the app-only part of the plan in the research report "Duolingo style reminders for Desert Pearl").

- The ask comes on the Saved screen, right after a person records something: Want a reminder when something is still open, with Turn on reminders and Not now. Leaving without an answer counts as Not now.
- The reminders card on Home is for every role now (it waited for a first save, and the farm manager never saw it). Not now hides it for 2 days, then 7, 14, 30 and 30; after the sixth time it stops asking, and reminders are turned on from My account.
- The card fits the phone: one tap to turn reminders on; the steps to allow them again when the phone has blocked them; on iPhone, add the app to the Home Screen first. A phone that allowed reminders before but lost them (new phone, cleared data) is signed up again without asking.
- Set up this phone, from the card, the Saved screen and My account: open the app from the Home Screen (Chrome, not Opera), allow reminders, stop the phone's battery saver from blocking them (steps for Samsung, Tecno, Infinix, itel, Xiaomi and Oppo; the phone is recognised where Chrome says which it is), and show a test reminder.

## v1.2.1 (15 Dec 2026)

- Error reports now carry the build as `v1.2.1-abc1234`. The `+` used before was stripped by the database, which joined version and commit into one ambiguous string (`v1.2.08a01f8c`).

## v1.2.0 (14 Dec 2026)

- The monthly workbook by email: a link signed by the database (`report_link`, good for a few hours) opens `/api/report`, which builds the same workbook as the in-app download from the server's copy of its figures (`report-data` edge function, migration 39). A scheduled task emails it with a short report: daily at 20:00 Nairobi for a test week, then Fridays at 20:00.

## v1.1.0 (14 Dec 2026)

The improvement series of 11 to 14 Dec 2026.

- Fingerprint or face sign-in (passkeys), offered after a password sign-in and in My account. For the owner and farm manager it also counts as the two-step code.
- Same as yesterday on Feed eaten and Water drunk: one tap fills yesterday's figures. Never on counts, and never for water in a house with a meter.
- The farm manager's 15 sections in groups (Today, Farm, Store and mill, Eggs and money, Records) in the menu and the side rail.
- Shorter long pages: the done steps fold into one row, Home shows 5 recent records, and the record lists load fewer rows at first.
- Choices stay in one row that scrolls sideways; money figures never break across lines.
- Gauge legends a phone can read; the weekly report never leaves an empty list in a sentence.
- Fewer colours and three button levels, with one filled button a screen.
- Faster Next in step-by-step forms.
- Reminders that reach staff: offered on Home after a person's first save; My account names them Reminders on this phone.
- Missed days on Home with what is missing; in the evening the whole-day sheet leads while two or more houses have no eggs.
- Banking check before cash counts, and unrecorded banking shown as Gaps.
- Records as a list with a detail view, a Record button that opens the role's main jobs, and a readability pass.

## v1.0.0 (29 Oct 2026)

The first production release and everything up to 10 Dec 2026: farm production, feed, water and medicine, egg collection, van dispatch, outlet stock and sales, money, reports, reminders, staff accounts with two-step sign-in, and account recovery.
