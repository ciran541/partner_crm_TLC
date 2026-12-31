# Disaster Recovery Guide

> HUB's database backups are **Supabase Pro's own** (since 14 Dec 2026, when the
> daily GitHub → Cloudflare R2 dump was stopped by the owner). This guide says
> what that protects, what it doesn't, and what to do in each kind of incident.
> Facts about Supabase checked against its docs on 18 Dec 2026:
> <https://supabase.com/docs/guides/platform/backups>,
> <https://supabase.com/docs/guides/platform/clone-project>.

---

> **Admins:** the same steps in plain words, plus a live check of each backup,
> are in HUB at **Admin → Recovery** (`/admin/recovery`). This file is the
> technical version for developers.

## 0. Which situation are you in?

| What happened | Go to | Data you lose |
|---|---|---|
| **A migration you just pushed damaged data** | **[Backup before every migration](#backup-before-every-migration)**: restore from the backup `db:push` took a minute before | Nothing, or minutes |
| Some rows are wrong or deleted (a mistake, a bad bulk action, one table damaged) | **[A. Bring back some data](#a-bring-back-some-data-most-incidents)** | Nothing else; live data stays as it is |
| The whole database is bad (a bad migration, widespread corruption) | **[B. Restore the whole database](#b-restore-the-whole-database)** | Everything since the backup you pick (up to 24h) |
| Uploaded documents (PDFs) are deleted | **[C. Bring back documents](#c-bring-back-documents)** | Supabase backups do **not** hold files |
| The Supabase project or account is gone | **[D. The project is gone](#d-the-project-or-account-is-gone)** | Supabase's backups go with the project |

**Before you do anything, write down when the problem started** (check the
Admin → Audit Log, Sentry, or ask who saw it first). You need a backup from
*before* that moment, and **backups are kept for 7 days only**: a problem found
on day 8 can't be undone from Supabase. Don't wait to start.

---

## 1. What is backed up

| Data | Where | Kept | Notes |
|---|---|---|---|
| **Whole database**: cases, payouts ledger, bank receipts, settings, rates, Knowledge, audit log, everything | Supabase Pro daily backup (Dashboard → Database → Backups) | **7 days** | One backup a day. Can be restored; can't be downloaded |
| **Agent logins** (`auth.users`, hashed passwords) | Inside the same daily backup | 7 days | Nobody re-registers after a restore |
| **Every `public` table, just before each migration push** | `backups/*.json.gz` on the computer that ran `npm run db:push` (or `npm run db:backup`) | Newest 10 | Data only, no logins, no files. Holds client data: never email, upload or commit it |
| Database structure (tables, functions, RLS) | `supabase/migrations/` in this repo | Forever | Rebuilds an empty project: `npx supabase db push --remote` |
| **Documents**: property case documents (`property-documents`) and Premium letters of offer (`insurance-documents`) | **Not in the Supabase backup.** Copied to the Shared Drive **TLC HUB Documents** (daily `/api/cron/drive-sync`, 4pm SGT; by hand: `npm run drive-sync`). First copy 18 Dec 2026. The Drive needs the service account as a member (Content manager) | Forever (the mirror never deletes) | `drive_sync_log` maps each Storage path to its Drive file id. Temporary LO-scan copies (`<user>/lo-read/`) aren't mirrored and aren't needed |
| Bank research archive (`bank-research` bucket: old UOB FX editions) | **Nowhere else** | n/a | Losing it loses old editions' "Original PDF" links; summaries stay in the DB |
| Banker rate messages (`rate-sources` bucket) | **Nowhere else** | n/a | The rates themselves and their history are in the DB |
| Property cases + agent profiles (Basic & Starter) | Google Sheet (live sync via Apps Script) | Forever | Last-resort fallback only, 34 case fields, see [D](#d-the-project-or-account-is-gone) |
| Old full database dumps | Cloudflare R2, `db/<year>/<month>/backup_*.tar.gz` | Until deleted | **Stopped 14 Dec 2026**: the newest is from that date or earlier |

### Known gaps (accepted)

- **No copy outside Supabase.** If the project is deleted, Supabase deletes its
  backups too ("we permanently remove all associated data, including any
  backups"). Keep the Supabase account protected: 2FA on, as few owners as possible.
- **7 days only.** Team plan keeps 14, Enterprise up to 30, or see PITR in [section 2](#2-optional-point-in-time-recovery-pitr).
- **Files are not in the database backup** (see table above).

---

## 2. Optional: Point-in-Time Recovery (PITR)

A paid Supabase add-on. It lets you restore to **any moment** (worst case you
lose ~2 minutes) instead of the last daily backup (up to 24 hours lost).

| Kept | Price (Dec 2026) |
|---|---|
| 7 days | ~$100 / month |
| 14 days | ~$200 / month |
| 28 days | ~$400 / month |

Turning PITR on **replaces** the daily backups. Not enabled today; it's the
owner's decision whether a day of agents' work is worth ~$100 a month.

---

## Backup before every migration

Supabase keeps one backup a day, so a migration that damages data at 4pm would
otherwise mean going back to last night. So migrations are always pushed with:

```bash
npm run db:push
```

It (1) lists the pending migrations and marks any containing `UPDATE … SET`,
`DELETE FROM`, `TRUNCATE`, `DROP TABLE`, `DROP COLUMN` or a column type change
(also inside trigger bodies, so it's a prompt to look, not a verdict);
(2) backs up every row of every `public` table to `backups/<date>_<time>_before-push.json.gz`
(~45s, through the Supabase Management API: no Docker, no password) and
**refuses to push if the backup fails**; (3) runs `npx supabase db push --remote`,
which asks you to confirm; (4) runs `npm run sync-schema`.

**If the migration damaged data:**

```bash
npm run db:restore -- latest                       # what's in the backup
npm run db:restore -- latest cases                 # what would be loaded (changes nothing)
npm run db:restore -- latest cases --yes           # loads it as hub_restore.cases__<time>
```

The old rows land **next to** the live table, never over it. The script prints
SQL to see the old rows as columns, find rows that are gone, and find rows whose
values changed. Copy back only what was damaged (watch HUB's triggers, see step 6
of section A), then `npm run db:restore -- --clean --yes`.

The backup also works any time: `npm run db:backup -- before-bulk-fix`.
It has no logins and no files; for those see sections B–D.

---

## A. Bring back some data (most incidents)

Restore a backup into a **separate, new project**, then copy only the damaged
rows back into live HUB. Live HUB stays up and no one loses today's work.

1. Supabase Dashboard → live project → **Database → Backups**.
2. Pick the newest backup from **before** the problem started →
   **Restore to a new project**. (Needs physical backups, which every project on
   Postgres 15.8.1.079 or newer has. It's billed extra per month while it exists;
   the price is shown before you confirm.)
3. The new project has **its own address and keys**. **Do not** put them in
   Vercel. It's only a place to read the old data from.
4. Find the rows you need in the new project (Table Editor, or SQL Editor
   for reading only).
5. Copy them into the live project. Small amounts: by hand, or with the admin
   edit screens so the change is logged. Larger amounts: export from the new
   project and insert using the live project's database connection
   (Dashboard → Connect → Session pooler, port 5432):
   ```bash
   OLD="postgresql://postgres.<new-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
   LIVE="postgresql://postgres.<live-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
   psql "$OLD"  -c "\copy (SELECT * FROM public.cases WHERE id IN ('…')) TO 'cases.csv' CSV HEADER"
   psql "$LIVE" -c "\copy public.cases FROM 'cases.csv' CSV HEADER"
   ```
6. Watch out for HUB's protective triggers. They're there on purpose; **don't
   disable them to make an insert work**:
   - `commission_payouts` rows can never be edited or deleted. Payment totals on
     `cases` are recomputed from that ledger and can't be written directly.
   - Follow-up and stage history triggers will add new history rows for the
     copied-back cases. That's expected.
   - If a trigger rejects the copy, stop and work out why before going further.
7. Check the result in HUB (see [After any restore](#after-any-restore)).
8. **Delete the new project** when you're done (Settings → General → Delete), so it stops being billed.

> ⚠️ A project restored from a backup starts running any `pg_cron` / `pg_net` jobs
> straight away. HUB has none today (its schedules are Vercel crons, which
> only call live HUB), so this is safe. Re-check it if that ever changes.

---

## B. Restore the whole database

Use this only when the live database as a whole is beyond repair. It
**replaces** the live database: everything since the chosen backup is lost.

1. Decide which backup (newest one from **before** the problem) and count what
   will be lost since then: new cases, follow-ups, payouts, bank receipts,
   rate publishes, new agents, settings changes.
2. Tell agents HUB will be down. The project is **inaccessible during the
   restore**; how long depends on database size.
3. Supabase Dashboard → **Database → Backups** → pick the backup → **Restore**
   → confirm.
4. When it's back, the address and keys are the same, so **Vercel needs no changes**.
5. **Re-apply migrations made after that backup.** The migration history went
   back in time with the database, so:
   ```bash
   npx supabase db push --remote --dry-run   # lists what's missing
   npx supabase db push --remote
   npm run sync-schema
   ```
   (Leave out the migration that caused the problem, if that's why you restored.)
6. Supabase notes: passwords of **custom database roles** aren't in the backup
   (HUB has none today), and replication slots must be dropped first (none today).
7. Re-enter what was lost: see [After any restore](#after-any-restore).

---

## C. Bring back documents

Supabase's database backups **don't contain files**, only the rows that point to
them. A restore never brings back a deleted PDF.

**`property-documents` / `insurance-documents`:** the Drive mirror has a copy
of every file it has synced (it never deletes, so files removed from HUB are still there).

1. Find the file's Storage path: `property_case_documents.file_url` (property)
   or `cases.closed_won_data -> lo_documents[].path` (Premium letters of offer).
2. Look it up in `drive_sync_log` (`storage_bucket`, `storage_path`) →
   `drive_file_id`. Or browse Drive: root folder (`GOOGLE_DRIVE_BACKUP_ROOT_FOLDER_ID`)
   → `Property CRM` / `Insurance CRM` → `<client name> - <case id start>`.
3. Download it from Drive and upload it to the **same bucket and same path** in
   Supabase Storage (Dashboard → Storage), so the existing row finds it again.
4. Many files: use a small script that reads `drive_sync_log`, downloads each
   `drive_file_id` with the service account and uploads it to its `storage_path`.
   Not written yet; write it when needed.

Files uploaded **after the last daily Drive run** (and before the loss) have no
copy anywhere.

**`bank-research`, `rate-sources`:** no copy. Lost files stay lost. HUB keeps
working: summaries and rates are in the database.

---

## D. The project or account is gone

Supabase deletes a project's backups with the project, so none of sections A–B
apply. What's left: this repo, the old R2 dumps (14 Dec 2026 or earlier), the
Drive document mirror, and the property Google Sheet. **Everything after the
newest R2 dump is lost**, except Basic & Starter cases still in the Sheet.

First, ask Supabase support straight away whether anything can be recovered.
Then:

### D1. New project
1. supabase.com → **New Project**, same region as Vercel (and Upstash).
   Save the database password.
2. Link the repo and deploy the Knowledge search function:
   ```bash
   npx supabase link --project-ref <new-ref>
   npx supabase functions deploy embed
   ```

### D2. Data
**From the newest R2 dump** (Cloudflare → R2 → the backup bucket → newest
`db/<year>/<month>/backup_*.tar.gz`). The dump carries its own structure, so
restore it into the **empty** project first:
```bash
tar -xzf backup_<timestamp>.tar.gz          # roles.sql schema.sql data.sql auth.sql
DB="postgresql://postgres.<new-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
psql "$DB" -f roles.sql      # errors for roles that already exist are fine
psql "$DB" -f schema.sql     # tables, functions, RLS as of the dump date
psql "$DB" -f data.sql       # all rows, same ids
psql "$DB" -f auth.sql       # agent logins with their original ids
```
Then bring the structure up to date with the migrations written after the dump.
Mark the ones already in the dump as applied (every migration up to the dump's
date), then push the rest:
```bash
npx supabase migration list --linked                         # what the CLI thinks is applied
npx supabase migration repair --status applied <version> …   # each migration up to the dump date
npx supabase db push --remote --dry-run                      # should list only the newer ones
npx supabase db push --remote
```
This route hasn't been rehearsed. Try it on a throwaway project first if time allows.

**If there's no usable dump:** build the structure from migrations
(`npx supabase db push --remote`). Basic & Starter cases and agent profiles can
then come back from the Google Sheet: Sheet → Extensions → Apps Script → run
`restoreToApp` (calls `/api/admin/property/restore-from-sheets`); agents
re-register with the same email; then run `restoreAgents`
(`/api/admin/property/restore-agents`), again after late sign-ups. Premium data
has no fallback.

### D3. Settings that aren't in any backup
- **Vercel** env vars → new values for `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; also update
  `.env.local`. **Redeploy.**
- **Supabase Auth settings**: Site URL `https://hub.theloanconnection.com.sg`,
  redirect URLs (`/auth/callback`), email templates, custom SMTP if used.
- **Storage**: the buckets come from migrations; check file-size limits match.
- **Edge Function secrets**, if any were set.

### D4. Documents
Copy `property-documents` / `insurance-documents` back from the Drive mirror
([section C](#c-bring-back-documents), the script route). Old R2 dumps also hold
`documents/` (property only, up to 14 Dec 2026):
`rclone copy R2:<bucket>/documents NEWSUPA:property-documents`.

---

## E. An admin can't sign in: lost phone

Two-step login is compulsory for admins. If another admin can still sign in:
**Admin → Users → the shield button** next to that person. They sign in with
their password and set it up again.

If nobody can sign in as an admin, use the Supabase account instead:

1. Supabase Dashboard → live project → SQL Editor. Find the account:
   `SELECT id, email FROM auth.users WHERE email = 'the-admin@example.com';`
2. Remove that account's devices: `DELETE FROM auth.mfa_factors WHERE user_id = '<id from step 1>';`
3. Sign in to HUB with the password. HUB asks to set up two-step login again.

This changes sign-in data only, never client data. It is why the Supabase
account itself needs two-step login and a safely stored recovery code.

---

## After any restore

**Check:**
- [ ] Admin login works; Admin Home shows no red background jobs
- [ ] An agent login works and sees only their own cases (Premium and Basic)
- [ ] A case opens with its workflow, follow-up and documents
- [ ] Rates page loads with today's SORA (if not, Admin → Rates → Refresh SORA)
- [ ] Earnings and Payouts totals look right
- [ ] Upload a test document, then delete it

**Re-enter anything done after the backup point:**
- [ ] **Payouts and bank receipts.** The money really moved, so re-record each one from the bank statement (Admin → Payouts)
- [ ] Rate publishes (Admin → Rates → re-publish the banks changed since)
- [ ] Company settings changes (Admin → Settings)
- [ ] Agents invited or signed up since: they no longer exist, so invite again
- [ ] Agents who changed their password since are back on the old one
- [ ] Tell agents which day their work was restored to, so they re-enter their own cases and follow-ups

---

## Test it

**A backup you've never restored isn't a backup.** Once a quarter, and after a
big schema change: do [A](#a-bring-back-some-data-most-incidents) steps 1–4
into a new project, open a few cases, then delete the project. Write the date here:

| Date | Who | Result |
|---|---|---|
| | | |

---

## Making DB changes

Schema changes go only through migration files, never the SQL Editor, so
`supabase/migrations/` can always rebuild the project (section D1):

```bash
npx supabase migration new describe_your_change
# write SQL in supabase/migrations/<timestamp>_describe_your_change.sql
npm run db:push      # backup first, then push, then sync-schema
```

Never push with a bare `npx supabase db push --remote`: `db:push` is what
takes the backup (see [Backup before every migration](#backup-before-every-migration)).

---

## Where things are

| Resource | Location |
|---|---|
| Supabase backups | Supabase Dashboard → live project → Database → Backups |
| Drive document mirror | Folder id in `GOOGLE_DRIVE_BACKUP_ROOT_FOLDER_ID` → `Property CRM` / `Insurance CRM` |
| Old R2 dumps (≤ 14 Dec 2026) | Cloudflare → R2 → backup bucket, `db/` and `documents/`. Setup notes: `docs/BACKUP_SETUP.md` |
| Property Google Sheet + Apps Script | Parent spreadsheet of `GOOGLE_APPS_SCRIPT_URL` → Extensions → Apps Script |
| Migrations | `supabase/migrations/` |
| Sheet restore endpoints | `app/api/admin/property/restore-from-sheets/route.ts`, `app/api/admin/property/restore-agents/route.ts` |
