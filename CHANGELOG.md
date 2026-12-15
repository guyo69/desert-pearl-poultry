# Changes

Desert Pearl Poultry Manager releases, newest first. Versions are `MAJOR.MINOR.PATCH`, shown as `v1.1.0` (see CLAUDE.md, Versions).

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
