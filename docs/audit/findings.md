# HUB full audit: findings log

Started 2026-12-08, after commit `5a1ed92`. Audit first, fix later: nothing here is fixed until approved.

**Lenses for every feature:** Job · Logic · Data & safety · UI · UX · Gaps & ideas
**Tags:** **Bug** (wrong now) · **Gap** (missing or inconsistent) · **Polish** (UI/UX friction) · **Idea** (new feature) · **Cleanup** (dead or duplicate code)
**Severity:** High (money, client numbers, security, data loss) · Medium (misleads or blocks a user) · Low

## Progress

| # | Area | Status |
|---|---|---|
| 1 | Money: commission terms, payouts, bank receipts, Earnings, admin edits | First pass done |
| 2 | Client numbers: Step 4, Rates page & desk, promotions, calculators | Code audit done |
| 3 | Daily agent work: New Case, import, case page, workflow, Track, Action Centre, closing | Code audit done |
| 4 | Insight: Dashboard, lead sources, TLC Dashboard | Code audit done |
| 5 | Content: Knowledge, News, Calendar, Banks' Insights | Code audit done (no new issues beyond X.2) |
| 6 | Platform: login, invites, sessions, Settings, Audit Log, AI Spend, crons, reminders | Code audit done |
| 7 | Basic & Starter: property cases, commission, documents, Calendar | Code audit done |
| UI | Live click-through at iPad size | **Not done**: needs a test login on a non-production database |
| X | Cross-cutting (whole HUB) | Collecting as found |

## Fix first (my recommendation)

All 11 done 2026-12-08/09, committed 2026-12-11 (`c5ed9e4`).

**Second batch, 2026-12-14** (not committed yet; 777 tests pass, no type errors; 3 migrations to push: `20261223000000_cron_runs`, `20261224000000_payout_date_floor`, `20261225000000_single_session`): ✅ 6.3 · ✅ 2.6 · ✅ 3.3 · ✅ 1.6 · ✅ 2.7 · ✅ 6.7 (made a real control). Also stopped the daily GitHub → R2 database backup (owner's decision).

1. ✅ **2.1** ABSD: married remission on the first home only (`absdForBuyers()`, 19 tests).
2. ✅ **6.6** Google Calendar CSRF: random one-time `state` + httpOnly cookie tied to the user (`lib/google/oauthState.ts`, 7 tests); the callback also checks the save.
3. ✅ **6.1 + 7.3 + 6.2** Limits: both `extract-lo` routes (`ai`, friendly message), `send-report` / `send-comparison` (`heavy`), `doc-request` (new `email` tier) + a 60s per-case cooldown on the three client emails (`claimCooldown`, released if sending fails); raw DB errors no longer shown.
4. ✅ **3.8** Autosave: one save at a time (newer answers queue behind it), automatic retry 5s/15s/30s, flush on app switch / page leave. **Not done:** a stale check against an admin's `workflow_data` correction (needs `updated_at` tracking across every write on the case page; low frequency).
5. ✅ **6.4** Reminders held for disabled agents (counted as `held` in the cron result; resumes if re-activated within the 3-day catch-up).
6. ✅ **7.1 + 7.2** Property input validated by zod (`lib/property/caseInput.ts`, both routes; also fixed `"null"` being saved as an address); document paths must be in the case owner's folder (tests).
7. ✅ **3.1 + 3.2** Lock-in limit enforced on a *changed* date in the single follow-up route; rule refusals are 400, not 500.
8. ✅ **X.1 + 1.1 + 2.9** `lib/shared/getJson.ts`. Fixed where a failure looked like "nothing": payout window (shows `–` + Retry, form hidden until known), the three bank pickers (failures no longer cached as an empty list; Retry), property notifications, Banks' Insights admin refresh, Rates page (no endless spinner; `LoadFailed` + Try again). **Left as is (harmless):** the 9 SORA loads, Knowledge side panel, follow-up history, admin property refresh, property New Case bank list.
9. ✅ **X.2** `lib/shared/dates.ts` (`todaySgt`, `daysFromTodaySgt`, tests); 11 call sites moved; property follow-up date now pure calendar maths. **Not done:** the SQL side (4.1) and a lint rule.
10. ✅ **2.3** Longest benchmark name wins (test). **Not done:** per-bank benchmark keys.
11. ✅ **1.2** Year view compares the same months last year; Month view shows last month (full) without a misleading %.

---

## Area 1: Money

**What's solid (no action):** the payout ledger is permanent and every payout recalculates the case; `record_commission_payouts()` locks each case, re-checks what's outstanding and makes a batch all-or-nothing; a double reversal is blocked by a unique index; per-case commission terms are stamped once at closing and frozen; `admin_edit_case()` blocks payout-moving edits once anything is paid and pins the closing month; the browser maths (`calculateCommission`) rounds the same way as SQL (`round(round(loan × rate) × share)`).

### 1.1 Payout window treats a failed load as "no payouts" · Bug · Medium
[RecordPayoutModal.tsx:53-62](../../components/insurance/earnings/RecordPayoutModal.tsx#L53-L62) parses the response without checking `res.ok`. A 401/500 gives `d.payouts = undefined`, which becomes `[]`: the admin sees "None recorded yet", **Paid so far $0** and the full amount pre-filled. The server still refuses an over-payment, so no money is lost, but the admin is told something false. While loading, "Paid so far" also shows **$0** instead of `–` (breaks the HUB loading rule).
**Fix:** check `res.ok`, keep `payouts === null` on failure with a retry, show `–` in the three figures until loaded.

### 1.2 Earnings comparison compares part of a period with a whole one · Bug · Medium
[EarningsOverview.tsx:58-63](../../components/insurance/earnings/EarningsOverview.tsx#L58-L63): **Month** = this month so far vs the whole of last month; **Year** = this year so far vs the whole of last year. On 5 March the Year view shows roughly −80% for an agent having a normal year. The Dashboard already does this correctly (same months, YTD vs same period last year), so the two pages disagree.
**Fix:** compare to the same period last time (1st–today of last month; Jan–this month of last year), label it "Same period last year". Reuse the Dashboard's helper in `dashboardStats.ts`.

### 1.3 Earnings shows "…" forever when the load fails · Bug · Low
[EarningsOverview.tsx:38-45](../../components/insurance/earnings/EarningsOverview.tsx#L38-L45): `null` means "loading **or failed**", so a failed load looks like an endless spinner. Loading and failed must look different (HUB rule).
**Fix:** pass an error state; show "Couldn't load · Retry".

### 1.4 Case page rounds commission to whole dollars; payouts are in cents · Polish · Low
The Closed Won card and the closing form use `$${Math.round(n)}` ([cases/[id]/page.tsx:1239](../../app/premium/(app)/cases/[id]/page.tsx#L1239), [:1844](../../app/premium/(app)/cases/[id]/page.tsx#L1844)). An agent sees "$1,350" on the case but "$1,349.55" on Earnings and in the payout. Small, but money figures that don't match create support questions.
**Fix:** use the shared `money()` from `EarningsOverview` (cents when not whole).

### 1.5 Closing date is always "today" · Gap · Medium (needs a product decision)
[cases/[id]/page.tsx:1154](../../app/premium/(app)/cases/[id]/page.tsx#L1154): `closedOn = existing.closed_at ?? todaySgt()`. An agent who submits on 2 Jan a deal the client accepted on 30 Dec gets it counted in January: Earnings month, Dashboard production, admin finance months, lock-in end estimate and the default follow-up all shift. It may be deliberate (stops back-dating to hit a month), but it isn't written down anywhere.
**Decide:** keep it (and say so in CLAUDE.md), or allow a date within the last N days, e.g. the LO acceptance date, with the admin seeing it.

### 1.6 Payout date has no lower bound · Polish · Low · ✅ Fixed 2026-12-14
**Done:** trigger `commission_payouts_date_floor` (every write path): not before the confirmed closing date, a reversal not before its payment; amber warning beyond 60 days on both payout screens.
The API and the modal only stop future dates ([payouts/route.ts:40](../../app/api/admin/insurance/payouts/route.ts#L40)). A typo can record a payout dated before the case closed (or in 2002), which then sits in the wrong month of the statement and the finance charts.
**Fix:** refuse a date before the case's closing date (in `record_commission_payouts()` and the reversal path); warn when it's more than ~60 days ago.

### 1.7 Batch with the same case twice gives a confusing error · Polish · Low
`record_commission_payouts()` processes a repeated `case_id` twice; the second pass finds nothing outstanding and fails the whole batch with "Nothing is outstanding on X". The UI uses a Set so it shouldn't happen today, but the API doesn't refuse duplicates up front.
**Fix:** reject duplicate `caseId`s in the zod schema.

### 1.8 `paid_commission_by_month()` is dead, and rounds differently · Cleanup · Low
No route calls it (checked `app/`, `lib/`, `components/`). It also rounds once (`round(loan × rate × share)`) instead of twice like every other money function, so it would disagree by a cent if anyone revived it, and the `commissionTerms.test.ts` "no typed constants" check keeps it alive for nothing.
**Fix:** drop it in the next migration.

### 1.9 A failed closing leaves uploaded Letters of Offer behind · Polish · Low
The closing form uploads the LO files first, then saves the case ([cases/[id]/page.tsx:1183-1229](../../app/premium/(app)/cases/[id]/page.tsx#L1183-L1229)). If the save fails (trigger rejection, network), the files stay in storage with no case pointing at them, and a retry uploads them again.
**Fix:** low priority; either reuse the stored paths on retry (as `storedLo` already does for read PDFs) or have the Drive/backup job ignore unreferenced files.

### 1.10 Docs drift: Premium does sync follow-ups to Google Calendar · Cleanup · Low
CLAUDE.md says "Insurance app does not yet use calendar integration", but [admin case route:194](../../app/api/admin/insurance/cases/[id]/route.ts) calls `syncInsuranceFollowUp()`. Check which is true and update CLAUDE.md (Area 6 will confirm).

---

## Area 2: Client numbers

**What's solid (no action):** BSD tiers and the ABSD rate table match IRAS (Feb-2023 bands, Apr-2023 ABSD); Step 4 ranking stays on the server behind the data-read guard; `useRecommendations` follows the loading rule (keeps the old list, flagged, when a refresh fails); promotions respect the start/end window, drop a tier the loan doesn't reach, and the bank is picked from the list, not typed; the package and promotion snapshots freeze what the client was quoted.

### 2.1 Purchase workflow undercharges ABSD for married couples on a 2nd/3rd property · Bug · **High** · ✅ Fixed 2026-12-08 (not committed yet)
**Done:** `absdForBuyers()` in `stampDuty.ts` is now the one joint-buyer rule (Purchase workflow + both stamp-duty calculator pages); the workflow's hint follows the calculation; 19 tests added in `financialCore.test.ts`. Still to do: check live Purchase cases quoted before the fix (married citizen + PR/foreigner, 2nd/3rd home).
[purchaseCalc.ts:217-219](../../lib/insurance/purchaseCalc.ts#L217-L219): `married && residencies.includes('singaporean') → 'singaporean'` for **every** property count. The remission for SC + PR/foreigner married couples only covers their **first** property. Example: SC married to a foreigner, buying a 2nd home for $1.5m: HUB says ABSD 20% = $300,000; IRAS charges the higher profile's rate, 60% = $900,000. SC + PR on a 2nd home: HUB 20%, IRAS 30%. This flows into the Purchase cash-needed figures and the client presentation.
The stamp-duty calculator page does this correctly ([stamp-duty/page.tsx:38-51](../../app/premium/(app)/calculators/stamp-duty/page.tsx#L38-L51)), so the workflow and the calculator disagree, despite the "can never disagree" comment. No test covers married couples.
**Fix:** move the joint/married logic into `stampDuty.ts` as one `absdFor({ residencies, married, propertyCount })`, used by the workflow, the calculator pages and the Knowledge calculator; add tests: SC+F married 1st (0%), 2nd (60%); SC+PR married 2nd (30%); SC+SC married 2nd (20%).

### 2.2 Every calculator page exists twice (Premium and Basic/Starter) · Cleanup · Medium
`app/premium/(app)/calculators/*` and `app/property/calculators/*` are near-identical copies (diff of stamp-duty: only the gate import and comments differ). Any fix (like 2.1, or X.1's fetch checks in amortization/BUC) has to be made twice, and the next one will be missed.
**Fix:** move each calculator body into `components/calculators/<Name>.tsx`; both routes become 3-line wrappers (property adds `PropertyPremiumGate`).

### 2.3 Bank benchmark lookup takes the first key that appears in the name · Bug · Medium
[ratePricing.ts:26-31](../../lib/insurance/ratePricing.ts#L26-L31) picks `Object.keys(benchmarks).find(k => ref.includes(k))`. With keys like `FHR1`/`FHR12` or `FHR2`/`FHR24`, a package pegged to FHR12 can be priced on FHR1 depending on key order: wrong rate, silently. Benchmarks are also one global list, not per bank, so two banks' "FD rate" pegs can't hold different values.
**Fix:** match the longest key (or an exact token match), and consider keying benchmarks by bank (`DBS:FHR6`).

### 2.4 Suitability warnings never move a package down the list · Gap · Medium (product decision)
[rateRecommend.ts:170-189](../../lib/insurance/rateRecommend.ts#L170-L189): the list is sorted by year-1 rate first; a "hard conflict" (e.g. 3-year lock-in for a client selling soon), savings and the fit score only break ties between identical rates. So the #1 card can be one the engine itself flags as unsuitable. The warning shows on the card, but CLAUDE.md describes this as "ranked best-first" with suitability.
**Decide:** keep rate order (agents read it as a ladder) but drop hard conflicts below the rest / put a "Fits this client" filter pill on; or keep as-is and correct the docs.

### 2.5 Step 4 load error has no retry · Polish · Low
`useRecommendations` re-fetches only when the case figures change. If the first load fails, the agent sees the error until they edit a figure or reload the page.
**Fix:** expose `retry()` and a Retry button on the error.

### 2.6 BSD shown with cents; IRAS rounds duty down to the dollar · Polish · Low · ✅ Fixed 2026-12-14
**Done:** `roundDutyDown()` / `absdAmount()` in `stampDuty.ts`, used by the Purchase and Decoupling engines, both calculator pages and the Knowledge calculator; tests added.
`computeBsdBreakdown()` returns unrounded totals (e.g. $24,600.50 on an odd price) while the calculator rounds ABSD with `Math.round`. IRAS rounds stamp duty **down** to the whole dollar. Check how the cents show on the presentation.
**Fix:** `Math.floor` the final BSD and ABSD in `stampDuty.ts`; update `financialCore.test.ts`.

### 2.7 Refinancing "exclude current bank" compares exact text · Polish · Low · ✅ Fixed 2026-12-14
[rateRecommend.ts:132](../../lib/insurance/rateRecommend.ts#L132): `pkg.bank !== criteria.currentBank`. "DBS" vs "DBS Bank" (an imported case) would leave the client's own bank in the refinancing list.
**Fix:** compare with `normalizeBankKey()`.

### 2.8 Lock-in average ignores the "thereafter" rate for unlisted lock-in years · Bug · Low
[ratePricing.ts:104-107](../../lib/insurance/ratePricing.ts#L104-L107): a package listing years 1–2 + Thereafter with a 3-year lock-in averages only years 1–2, so the year-3 (usually higher) rate is left out of the savings figure. Rare shape, but it flatters the saving when it happens.
**Fix:** extend `perYear` with the Thereafter entry up to the lock-in length.

### 2.9 Rates page spins forever when the network drops · Bug · Medium
[RatesView.tsx:91-98](../../components/insurance/rates/RatesView.tsx#L91-L98): `load()` has no `try/finally`. If the request fails outright (iPad loses signal, a gateway timeout returns HTML so `res.json()` throws), `loading` never turns off: an endless spinner, no message, no retry. On a server error it shows an alert, but once the agent types a loan the page then reads like "no packages match", which looks like there are no deals.
**Fix:** `try/catch/finally`; a failed load shows `LoadFailed` with Retry instead of the results area, never the "no matches" empty state.

---

## Area 3: Daily agent work

**What's solid (no action):** the follow-up route is the single write path, runs as the caller (so history records who) and keeps Closed Won/Lost behind their forms; the mass-import commit re-validates every row and re-checks duplicates on the server, and tells the agent exactly how to recover from a mid-way failure; the import review never silently skips a problem row and can fix a value across all rows at once.

### 3.1 Lock-in follow-up limit is checked by bulk updates but not by single updates · Gap · Medium
[bulk-followup/route.ts:49](../../app/api/insurance/cases/bulk-followup/route.ts#L49) refuses a date past the lock-in limit; the single-case route [followup/route.ts](../../app/api/insurance/cases/[id]/followup/route.ts) doesn't check it at all. The screen (`FollowUpUpdateForm`) sets `max=`, but an older tab, an iPad date picker that ignores `max`, or a direct API call saves a date the business rule forbids. With the DB trigger parked, the single route is the only server-side place left to enforce it.
**Fix:** call `followUpLimit()` in the single route exactly as the bulk route does (same message).

### 3.2 Follow-up rule errors come back as "500 server error" · Polish · Low
[followup/route.ts:118-121](../../app/api/insurance/cases/[id]/followup/route.ts#L118-L121) passes the DB's agent-friendly message through but with status 500, so logs and Sentry count a normal business-rule refusal as a server failure.
**Fix:** 400/403 for `42501` / `23514`; 500 only for real failures.

### 3.3 Duplicate check pages through cases without a fixed order · Bug · Low · ✅ Fixed 2026-12-14
[caseIntakeServer.ts:19-24](../../lib/insurance/caseIntakeServer.ts#L19-L24): `.range()` paging with no `.order()`. Postgres doesn't promise the same order between pages, so for an agent with more than 1,000 cases a page can repeat or skip rows, and an existing client can be imported again as a duplicate.
**Fix:** add `.order('id')`.

### 3.4 Import review is heavy on iPad for big files · Polish · Medium
Up to 2,000 rows are rendered at once with no virtualisation, every row is re-validated on each keystroke, and every row with a problem is forced open (up to 28 inputs each) and can't be collapsed ([CaseImportReview.tsx:153](../../components/insurance/cases/CaseImportReview.tsx#L153)). A messy 1,000-row export means thousands of inputs on screen. The Lock-in column also shows `2027-03-15` while the inputs ask for `DD/MM/YYYY`.
**Fix:** open only the first ~20 problem rows (or one at a time with "Next problem"), allow collapsing, page the table at ~100 rows; show dates as DD/MM/YYYY.

### 3.5 "Interest over the lock-in" is copied into 3 workflow screens, and the Purchase copy differs · Bug · Low (rule breach)
`interestOverPeriod()` lives inside `RefinancingWorkflow.tsx`, `DecouplingWorkflow.tsx` and `PurchaseWorkflow.tsx`. This is client-facing maths sitting in UI files, which breaks the "Shared financial core" rule. The Purchase copy rounds the tenure to whole years for the principal but not for the instalment, so a 27.5-year tenure gives a slightly wrong interest figure (the other two copies don't).
**Fix:** one `interestOverPeriod()` in `loanCalc.ts` (month-based, like the Refinancing copy), with a test; delete the three copies.

### 3.6 The four workflows are ~2,000 lines each with copied building blocks · Cleanup · Medium (structural)
`Refinancing` 2,310 · `Decoupling` 2,320 · `Purchase` 2,142 · `EquityLoan` 1,812 lines. `Section`, `PillSelect`, `YesNo`, `money`, `pct`, `num` are defined in all four; `OwnershipBar`, `ProposalView`, `NextStepCard`, `TenureComparison` in two or three. This is why the "apply every workflow improvement to all four" rule exists, and why it's easy to miss one.
**Fix (gradual, not a rewrite):** move the shared building blocks into `WorkflowStep.tsx` / a `workflow/parts/` folder one at a time, so a fix lands once.

### 3.8 Workflow autosave can save an older version over a newer one · Bug · Medium
[cases/[id]/page.tsx:176-220](../../app/premium/(app)/cases/[id]/page.tsx#L176-L220): every change schedules a save of the **whole** `workflow_data` 800ms later, and saves aren't queued. On a slow iPad connection, save A (sent) can still be in flight when save B (newer) is sent; if A lands second, the agent's latest answers are silently replaced by older ones. The write also has no stale check, so an admin correction to `workflow_data` (allowed via `admin_edit_case`) is overwritten by the agent's next keystroke if their page was already open. A failed save shows an error but isn't retried; closing the tab within 0.8s of typing loses that change.
**Fix:** one save at a time (if a save is running, remember the latest data and send it when the first finishes); send `updated_at` and refuse/merge if the row moved; retry a failed save with "Not saved · Retry" next to the save indicator; flush on `pagehide`.

### 3.7 Old `/dashboard` pages load a full 195-line sidebar layout just to redirect · Cleanup · Low
`app/dashboard/*` are 5-line `redirect()` pages under a client layout that does its own Supabase auth check first, so a stale bookmark flashes the old sidebar before moving on.
**Fix:** add `/dashboard` and `/dashboard/:path*` → `/premium` redirects in `next.config.ts` (like the other old addresses) and delete the folder.

---

## Area 4: Insight

**What's solid (no action):** `dashboard_analytics()` groups closings, leads, wins and losses by **Singapore** month; the maths lives in tested `dashboardStats.ts`; YoY compares the same months; conversion cohorts are marked provisional while leads are open; drafts never count.

### 4.1 Two older SQL functions still group by UTC · Bug · Low
`case_summary()` "monthly" (`to_char(created_at, 'YYYY-MM')`, [20261222000000:320](../../supabase/migrations/20261222000000_commission_terms.sql#L320)) and `search_cases()` `p_month` / `p_from` / `p_to` (`p_from::timestamptz` is midnight **UTC** = 8am SGT, same file :686-688) put a case created at 7am SGT on the 1st into the previous month or outside a date-range filter. `case_summary.follow_ups.overdue` also counts **today** as overdue (`<= CURRENT_DATE`, UTC), unlike the Action Centre.
**Fix:** next time `search_cases` is redefined (copy the newest!), use `(c.created_at AT TIME ZONE 'Asia/Singapore')` for month/date filters; same for `case_summary`.

---

## Area 6: Platform & security

**What's solid (no action):** every one of the 130 API routes has an auth guard (the only exceptions are signup/forgot-password, which validate invites/rate-limit, and a dev route that 404s outside development); every route that serves rates, promotions, Knowledge or Banks' Insights calls `guardDataRead()`; `compare-pdf` and `send-comparison` only take 2–3 package ids the agent can already see, published only.

### 6.1 Paid AI and client-email routes have no per-agent limit · Gap · **High** (cost)
| Route | What one call costs | Limit |
|---|---|---|
| [extract-lo](../../app/api/insurance/cases/extract-lo/route.ts) | Claude vision on up to N LO pages (paid) | **none** |
| [send-report](../../app/api/insurance/cases/[id]/send-report/route.ts) | Chromium PDF + email **to the client** | **none** |
| [send-comparison](../../app/api/insurance/cases/[id]/send-comparison/route.ts) | Chromium PDF + email **to the client** | **none** |
| [doc-request](../../app/api/insurance/cases/[id]/doc-request/route.ts) | email **to the client** | **none** |
| compare-pdf, earnings/statement | Chromium PDF | `heavy` ✓ |

A retry loop in the browser, a double-tap on a slow iPad, or a misbehaving account can run up AI spend, tie up Chromium memory for everyone, or send a client the same email many times (Spam Act exposure). CLAUDE.md says Upstash covers "AI, PDF" limits, so these look like misses rather than choices.
**Fix:** `rateLimitUser(user.id, '<name>', 'heavy')` at the top of each (AI one: also a daily cap). For the three client emails, add a per-case cooldown (e.g. same email type to the same case once per 2 minutes) to stop double-sends.

### 6.2 `send-comparison` / `send-report` return raw database errors · Polish · Low
`Failed to load case: ${error.message}` ([send-comparison/route.ts:47](../../app/api/insurance/cases/[id]/send-comparison/route.ts#L47)) shows Postgres wording to the agent and hints at the schema.
**Fix:** log it, return "Couldn't load this case. Try again."

### 6.6 Google Calendar connect has no CSRF protection · Bug · **High** (security)
[google/callback/route.ts](../../app/api/property/google/callback/route.ts) + [oauth.ts:38-44](../../lib/google/oauth.ts#L38-L44): the OAuth `state` is just `'property' | 'insurance'`, not a random value tied to the user's browser. An attacker can start the flow with **their own** Google account, take the returned `code`, and send a logged-in HUB agent a link to `/api/property/google/callback?code=<attacker's code>`. The callback stores the attacker's refresh token on the agent's profile, and from then on HUB writes that agent's follow-ups (client names, mobiles, case links) into the attacker's calendar. The callback also ignores the DB update's error and would mark the calendar "connected" with a null token if Google returned none.
**Fix:** generate a random `state`, store it in a short-lived httpOnly cookie in `/google/auth`, and in the callback refuse unless it matches; encode the app ('insurance'/'property') inside it. Check the update result. Both start routes ([insurance](../../app/api/insurance/google/auth/route.ts), [property](../../app/api/property/google/auth/route.ts)) use the fixed state, so one fix in `oauth.ts` + the callback covers both.

### 6.7 "One device at a time" is enforced only by the login page · Gap · Low · ✅ Fixed 2026-12-14
**Done (as a real control):** `lib/auth/singleSession.ts` in middleware + `getServerUser()`: newest sign-in wins whatever the path, older sessions are signed out (`/login?reason=elsewhere`). Admins exempt. Limit: a replaced browser's direct RLS access lasts until its access token expires (≤1h).
`register-session` is called from [login/page.tsx:100-102](../../app/login/page.tsx#L100-L102). Signing in any other way (another tab's Supabase client, the password-reset link, `?add=1`) doesn't sign out the other devices, so seat-sharing is easy for anyone who knows. Fine as a convenience; not a licence control.
**Fix (if it should be a real control):** record a `current_session_id` on the profile at login and have `getServerUser()` reject other sessions.

### 6.8 Docs drift confirmed: Premium does use Google Calendar · Cleanup · Low
The OAuth callback serves `state=insurance` (→ `/premium/profile`) and the follow-up routes sync Premium follow-ups. Update CLAUDE.md's "Insurance app does not yet use calendar integration" (closes 1.10).

### 6.3 Nobody is told when a daily job fails · Gap · Medium · ✅ Fixed 2026-12-14
**Done:** `cron_runs` + `runCronJob()` around all 8 jobs, Sentry on failure (and on a missing `CRON_SECRET`), "Background jobs" panel + red To do items on Admin Home. Held reminders (disabled agent) are reported as `heldCases`, not failures.
The 8 crons ([vercel.json](../../vercel.json)) return their errors as JSON to Vercel and nothing else: no Sentry, no "last successful run" record. SORA has its own stale warning, but a broken client-reminder, Drive backup, news or Banks' Insights job can fail silently for weeks (client reminders only catch up 3 days, then are lost).
**Fix:** a small `cron_runs` table (job, started, finished, ok, counts, errors), written by a wrapper around every cron; Sentry on `ok=false`; an Admin → System "Background jobs" card showing each job's last success, red after 2 missed days.

### 6.4 Clients of a departed agent still get reminders naming that agent · Bug · Medium
[processInsuranceFollowUps.ts:43-53](../../lib/insurance/processInsuranceFollowUps.ts#L43-L53) selects every opted-in Closed Won case without checking the owner. When an agent leaves (account **disabled**), their clients keep getting WhatsApp + email reminders that say "contact <departed agent>", with the agent's old mobile and email as reply-to. The client then contacts someone no longer at TLC (lost business, and a PDPA/brand issue).
**Fix:** skip cases whose owner is disabled and list them for the admin ("N reminders held: agent disabled, reassign the cases"). Longer term: case reassignment (see ideas).

### 6.5 Client reminder job has no time budget · Polish · Low
Reminders are sent one by one (Privyr then email) inside a 60s function. On a heavy day it can time out half-way; the rest catch up the next day, but only for 3 days.
**Fix:** stop starting new cases after ~45s (like `ingestAll()`), report "N left for tomorrow".

---

## Area 7: Basic & Starter (property app)

### 7.1 Property case creation barely validates its input · Bug · Medium
[property/cases/route.ts:95-120](../../app/api/property/cases/route.ts#L95-L120) only checks that type, name and mobile exist. Everything else goes straight in: a negative or text `outstanding_loan_amount` produces a negative or odd **commission** (computed from it on the server), `case_type` isn't checked against the list, text fields have no length cap, `year_rates` can be any array, and a malformed `letter_of_offer_date` makes `toISOString()` throw → 500. A non-string `client_name` also throws. The Premium routes all use zod; this one predates that.
**Fix:** a zod schema like the Premium routes (money ≥ 0 and ≤ 999,999,999, enums for type/category/package, date regex, max lengths); the same for `PATCH /api/property/cases/[id]` (where `Number('abc')` = NaN, which Postgres numeric stores as `NaN`).

### 7.2 A property document can point at any file in the bucket · Bug · Medium (security, defence in depth)
[documents/route.ts:45-53](../../app/api/property/cases/[id]/documents/route.ts#L45-L53) stores whatever `file_url` the agent sends; [cases/[id]/route.ts:43-51](../../app/api/property/cases/[id]/route.ts#L43-L51) then signs it with the **service role**. An agent who knows another agent's file path could attach it to their own case and download it (a client's Letter of Offer). Paths contain random ids, so guessing is impractical, but the Premium admin route already refuses paths outside the case's folder and this one doesn't.
**Fix:** refuse a `file_url` that doesn't start with `<case owner id>/<case id>/` or contains `..`.

### 7.3 Property extract-lo also has no rate limit · Gap · Medium (cost)
[property/cases/extract-lo/route.ts](../../app/api/property/cases/extract-lo/route.ts) calls paid Claude like the Premium one (6.1) with no `rateLimitUser`. Same fix.

---

## Cross-cutting (whole HUB)

### X.1 20 screens read a response without checking it succeeded · Bug · Medium
Pattern `fetch(...).then(r => r.json())` with no `res.ok` check: a server error is read as an empty/odd result, which breaks the HUB rule "never swallow a failed fetch as an empty list". Files:
`app/admin/property/cases/[id]/page.tsx`, `app/premium/(app)/calculators/{amortization,buc,partial-repayment}/page.tsx`, `app/premium/(app)/cases/[id]/page.tsx`, `app/property/calculators/{amortization,buc}/page.tsx`, `app/property/cases/new/page.tsx`, `app/property/notifications/page.tsx`, `components/insurance/bank-intelligence/BankIntelligenceAdminView.tsx`, `components/insurance/BankDropdown.tsx`, `components/insurance/earnings/RecordPayoutModal.tsx`, `components/insurance/followup/FollowUpHistory.tsx`, `components/insurance/knowledge/ContextualKnowledge.tsx`, `components/insurance/workflow/{Decoupling,EquityLoan,Purchase,Refinancing}Workflow.tsx`, `components/insurance/workflow/MultiBankSelect.tsx`, `components/property/BankDropdown.tsx`.
**Fix:** one small `getJson()` helper that throws on `!res.ok`, then replace these one by one (each checked as its area is audited).

### X.2 13 places work out "today" in UTC, not Singapore time · Bug · Medium
`new Date().toISOString().slice(0, 10)` is yesterday between 00:00 and 08:00 SGT: the exact problem `todaySgt()` was written to fix. Where it matters most:
- [cases/page.tsx:148](../../app/premium/(app)/cases/page.tsx#L148): Cases date pickers' "today" ceiling and "this month" (on the 1st before 8am, "this month" is last month).
- [lib/property/processReminders.ts:18](../../lib/property/processReminders.ts#L18) and [app/property/followup/page.tsx:53](../../app/property/followup/page.tsx#L53): Basic/Starter reminder cron and follow-up page; correct only while the cron happens to run after 08:00 SGT.
- [lib/insurance/extractPromotion.ts:91](../../lib/insurance/extractPromotion.ts#L91): tells Claude the wrong "today" for a bank message read early in the morning, so "until this Sunday" can resolve to the wrong date.
- [app/api/property/cases/route.ts:162](../../app/api/property/cases/route.ts#L162): property default follow-up date.
- Also: `resources/calendar` pages (both apps), `economicCalendar.ts:309`, the calendar/news admin editors' default dates, `domestic-rates` route, `dev/test-privyr`.
**Fix:** replace all with `todaySgt()` (move it out of `promotions.ts` into `lib/shared/dates.ts` so property code doesn't import from insurance promotions). Add a lint rule banning `toISOString().slice(0, 10)`.

### X.3 Much of HUB's text is too small and too faint for an iPad · Polish · Medium (UX, whole HUB)
Counted across `app/` + `components/`: **187** uses of `text-[10px]` and **616** of `text-[11px]` (labels, hints, statuses, the Track/Cases badges), plus **959** uses of `text-slate-400` and **108** of `text-slate-300` for text. On white, slate-400 is about 2.6:1 contrast and slate-300 about 1.5:1; the readable minimum (WCAG AA) is 4.5:1. Most agents use HUB on an iPad at arm's length, often in daylight beside a client, so 10–11px pale-grey uppercase labels are where people squint or miss things (e.g. "Full outstanding by default; lower it for a partial payment", "No later than …", "Owed / Paid so far" labels).
**Fix (design-system level, not screen by screen):** in `globals.css` define `.text-hint` (12px, slate-500 = 4.8:1) and `.text-label` (11px→12px, slate-600, uppercase); replace `text-[10px]` with the label class and `text-slate-400` **for text** with slate-500 (icons and borders can stay). Do it per area as each is fixed, checking on an iPad.

### X.4 Tap targets below 44px on some icon buttons · Polish · Low
Most primary buttons already use `min-h-[44px]` (45 places), but icon buttons like the import review's edit/remove (`p-1.5` ≈ 26px, [CaseImportReview.tsx:326-332](../../components/insurance/cases/CaseImportReview.tsx#L326-L332)) and ~16 other `h-7`/`h-8`/`p-1` buttons are hard to hit with a finger, and a mis-tap on "Remove row" next to "Edit" is easy.
**Fix:** a shared `IconButton` (44×44 hit area, small visible icon), used everywhere.

---

## Gaps & ideas (fresh-eyes product view)

These aren't bugs; they're what a new agent, admin or future customer would reasonably expect next. Ordered by value to TLC as I see it. **Each needs your yes/no before any work.**

| # | Idea | Why it matters | Builds on |
|---|---|---|---|
| I1 | **Reassign an agent's cases** (admin: pick cases or "all", choose new agent; history, payouts and the original agent's earnings stay put) | Today there's no way to hand over a departed agent's clients; it's also the proper fix behind 6.4. Every brokerage buying HUB will need it. | `admin_edit_case` pattern, audit log |
| I2 | **"Rates moved" nudges**: when a bank's rates are published, the Action Centre flags open cases whose Step 4 pick (frozen snapshot) is from that bank, with the old → new rate | Agents re-quote before the client hears it elsewhere; uses data HUB already has (snapshots + `rate_versions`). | `publishBank()`, `selected_package_snapshot` |
| I3 | **Promotion about to expire on a proposed case**: nudge 3 days before `ends_on` when the client's proposal includes that promotion | Promotions are perishable by design; this turns the expiry into an action ("submit before Friday to keep the $1,200"). | `promo_snapshot`, Action Centre |
| I4 | **"Coming up" on Earnings**: the agent's own future commission from lock-ins ending in the next 12 months (next-cycle outstanding × current terms) | Motivating, and it's already computed for TLC's own forecast (`finance_overview.refi`); agents only see it per case. | `combined_outstanding`, `own_earnings()` |
| I5 | **Background jobs health card** (see 6.3) | Silent failures become visible the same day. | new `cron_runs` |
| I6 | **Closing date decision** (see 1.5) | Month attribution for earnings and production. | closing form |
| I7 | **Agent export of their own cases** (CSV): yes or deliberately no? | Agents ask for it; but client lists are TLC's asset. Worth deciding explicitly and writing down either way. | `own_cases()` |

---

## Checked in the second pass and found sound (no action)
- **Invites & signup:** both signup routes re-validate the invite on the server, scope it to the right app, lock it to the invited email, rate-limit, and burn it after use; a second use of the same link fails because the email already exists.
- **Company Settings save:** stale-edit check is atomic (`update … where updated_at = <seen>`), every change is validated by the schema and written to the Audit Log as old → new; money settings refuse to change until per-case terms exist.
- **Track board:** moves save only through the follow-up form (no half-saved drag), "today" is Singapore time, a failed refresh keeps the old cards with Retry.
- **Content (Area 5):** the AI routes (Knowledge Ask, news summaries) are rate-limited; the Banks' Insights archive serves the bank's PDFs only to logged-in users, published + not hidden, behind the data-read guard; the News feed and Banks' Insights page show a real error on failure.
- **Property reminders cron:** marks each reminder once and skips cases no longer eligible.

## Not yet covered
- **Live UI pass on an iPad-sized screen** (Track drag/hold, Action Centre tabs, closing forms, Revisit, Rates desk compare screen): needs a test login on a non-production database. Everything above is from reading the code.
