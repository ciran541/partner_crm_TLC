'use client'

import { useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ExternalLink, Info, LifeBuoy, XCircle } from 'lucide-react'
import Skeleton from '@/components/shared/Skeleton'
import { ErrorBox, PageTitle, Panel, useGet, when } from '@/components/admin/ui'
import { fileSize, type BackupRun, type LastMigration, type Tone, type Verdict } from '@/lib/recovery/status'

interface Data {
    changes: { verdict: Verdict; lastMigration: LastMigration | null; runs: BackupRun[] | null }
    daily: { backupsUrl: string | null }
    documents: { verdict: Verdict; used: number | null; missing: number | null; lastCopyAt: string | null; driveUrl: string | null }
}

const TONE: Record<Tone, { icon: typeof Info; text: string; ring: string; bg: string }> = {
    good: { icon: CheckCircle2, text: 'text-emerald-700', ring: 'border-emerald-200', bg: 'bg-emerald-50' },
    warn: { icon: AlertTriangle, text: 'text-amber-700', ring: 'border-amber-200', bg: 'bg-amber-50' },
    bad: { icon: XCircle, text: 'text-red-600', ring: 'border-red-200', bg: 'bg-red-50' },
    info: { icon: Info, text: 'text-[#0369a1]', ring: 'border-sky-200', bg: 'bg-sky-50' },
}

/** Admin → Recovery: how HUB's data is protected, and what to do if something goes wrong. */
export default function RecoveryPage() {
    const { data, error } = useGet<Data>('/api/admin/recovery')
    const title = <PageTitle icon={LifeBuoy} title="Recovery" subtitle="How HUB's data is kept safe, and what to do if something goes wrong." />

    return (
        <div className="space-y-5">
            {title}
            {error && <ErrorBox message={error} />}

            <section className="space-y-3">
                <h2 className="text-base font-bold text-[#052d4a]">Is HUB protected right now?</h2>
                {!data ? (!error && <div className="grid gap-3 lg:grid-cols-3"><Skeleton height={190} radius={14} /><Skeleton height={190} radius={14} /><Skeleton height={190} radius={14} /></div>) : (
                    <div className="grid gap-3 lg:grid-cols-3">
                        <StatusCard title="Backup before every change" verdict={data.changes.verdict}>
                            <p>Each time HUB&apos;s database is changed, a full copy is saved first on the computer that made the change.</p>
                        </StatusCard>
                        <StatusCard title="Supabase's daily backup"
                            verdict={{ tone: 'info', headline: 'Kept by Supabase for 7 days', detail: 'One copy of the whole database every day, logins included. HUB can’t read this list itself.' }}
                            action={data.daily.backupsUrl && <LinkButton href={data.daily.backupsUrl}>Open in Supabase</LinkButton>}>
                            <p>Files (PDFs) aren&apos;t in it: they&apos;re protected by the Google Drive copy.</p>
                        </StatusCard>
                        <StatusCard title="Documents copied to Google Drive" verdict={data.documents.verdict}
                            action={data.documents.driveUrl && <LinkButton href={data.documents.driveUrl}>Open Drive folder</LinkButton>}>
                            <p>
                                {data.documents.lastCopyAt ? <>Last copied {when(data.documents.lastCopyAt)}. </> : null}
                                Every uploaded document is copied each day at 4pm.
                            </p>
                        </StatusCard>
                    </div>
                )}
            </section>

            {data && <RecentBackups runs={data.changes.runs} />}

            <Panel title="Not covered" subtitle="Worth knowing, nothing to do today">
                <ul className="text-sm text-slate-600 space-y-2 list-disc pl-5">
                    <li>Old bank research PDFs and banker rate messages aren&apos;t copied. If they were lost, HUB would keep working: the summaries and rates are in the database.</li>
                    <li>If the Supabase project itself were deleted, its daily backups would go with it. Keep two-step login on for the Supabase account, have as few owners as possible, and keep the payment card up to date.</li>
                </ul>
            </Panel>

            <Panel title="Something went wrong? Pick what happened" subtitle="Simple steps for each situation. Your developer has the technical version.">
                <div className="space-y-2">
                    {SCENARIOS.map(s => <ScenarioItem key={s.key} s={s} links={{ supabase: data?.daily.backupsUrl ?? null, drive: data?.documents.driveUrl ?? null }} />)}
                </div>
            </Panel>

            <Checklist />

            <p className="text-xs text-slate-400 pb-4">For developers: the full technical steps are in docs/DISASTER_RECOVERY.md in HUB&apos;s code.</p>
        </div>
    )
}

function StatusCard({ title, verdict, action, children }: { title: string; verdict: Verdict; action?: ReactNode; children?: ReactNode }) {
    const t = TONE[verdict.tone]
    const Icon = t.icon
    return (
        <section className={`card p-4 sm:p-5 border ${t.ring} flex flex-col gap-3`}>
            <h3 className="text-sm font-bold text-[#052d4a]">{title}</h3>
            <div className={`rounded-lg ${t.bg} px-3 py-2.5`}>
                <p className={`text-sm font-bold flex items-center gap-1.5 ${t.text}`}><Icon size={16} className="shrink-0" /> {verdict.headline}</p>
                <p className="text-xs text-slate-600 mt-1">{verdict.detail}</p>
            </div>
            <div className="text-xs text-slate-500 space-y-1 flex-1">{children}</div>
            {action}
        </section>
    )
}

function LinkButton({ href, children }: { href: string; children: ReactNode }) {
    return (
        <a href={href} target="_blank" rel="noopener noreferrer"
            className="min-h-11 px-4 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-[#0369a1] inline-flex items-center justify-center gap-2 hover:bg-slate-50">
            {children} <ExternalLink size={14} />
        </a>
    )
}

function RecentBackups({ runs }: { runs: BackupRun[] | null }) {
    return (
        <Panel title="Backups saved before changes" subtitle="The files stay on the computer that made them (its backups folder). They hold client details: never email or upload them.">
            {runs == null ? <p className="text-sm text-red-600">Couldn&apos;t load the list.</p>
                : runs.length === 0 ? <p className="text-sm text-slate-500">None recorded yet. The next database change made with npm run db:push will appear here.</p>
                    : (
                        <ul className="divide-y divide-slate-100">
                            {runs.map(r => (
                                <li key={`${r.taken_at}-${r.file_name}`} className="py-2.5 flex items-start justify-between gap-3 text-sm">
                                    <div className="min-w-0">
                                        <p className="font-semibold text-slate-700">{when(r.taken_at)}</p>
                                        <p className="text-xs text-slate-500">{purpose(r)}</p>
                                    </div>
                                    <p className="text-xs text-slate-500 whitespace-nowrap text-right">
                                        {fileSize(r.size_bytes)}<br />{r.row_count.toLocaleString('en-SG')} records
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
        </Panel>
    )
}

function purpose(r: BackupRun): string {
    const n = r.migrations?.length ?? 0
    if (!n) return 'Saved by hand'
    const what = `before ${n} database ${n === 1 ? 'change' : 'changes'}`
    return r.pushed === false ? `Saved ${what}, which were then cancelled` : `Saved ${what}`
}

interface Scenario {
    key: string
    title: string
    see: string
    lost: string
    notice: string
    who: string
    steps: string[]
    link?: 'supabase' | 'drive'
    note?: string
}

const SCENARIOS: Scenario[] = [
    {
        key: 'change',
        title: 'A change to HUB just broke something',
        see: 'Right after an update, figures look wrong or records are missing.',
        lost: 'Nothing',
        notice: 'Usually not',
        who: 'Your developer',
        steps: [
            'Write down what looks wrong and when you first noticed it.',
            'Don’t make any more changes to HUB until it’s fixed.',
            'Ask your developer to bring the damaged records back from the backup saved just before the change (listed above).',
            'Only the damaged records are put back, so everyone’s work since then stays.',
            'Check those records in HUB look right again.',
        ],
    },
    {
        key: 'some',
        title: 'Some records are wrong or deleted',
        see: 'A case, payout or setting is wrong or gone, and it wasn’t caused by an update. You may notice days later.',
        lost: 'Nothing',
        notice: 'No',
        who: 'Your developer',
        steps: [
            'Write down which records, and when they were last right. Supabase keeps only 7 days of backups, so don’t wait.',
            'In Supabase, open Backups and choose “Restore to a new project” with the day before the problem. This makes a separate copy; live HUB isn’t touched.',
            'Your developer copies only the damaged records from that copy back into HUB.',
            'Delete the copy afterwards: it costs a little for each day it exists.',
        ],
        link: 'supabase',
    },
    {
        key: 'all',
        title: 'HUB’s database is badly broken',
        see: 'Many things are wrong at once and fixing records one by one isn’t possible.',
        lost: 'Everything since the backup you pick (up to one day)',
        notice: 'Yes: HUB is offline during the restore, and recent work has to be entered again',
        who: 'You or your developer',
        steps: [
            'Pick the latest daily backup from before the problem started.',
            'Tell agents HUB will be offline for a while.',
            'In Supabase → Backups, click Restore on that backup and confirm.',
            'When HUB is back, work through the checklist below, especially payouts recorded since the backup.',
            'Tell agents which day their work was restored to, so they can re-enter what they did since.',
        ],
        link: 'supabase',
    },
    {
        key: 'docs',
        title: 'Documents (PDFs) are missing',
        see: 'A letter of offer or uploaded file won’t open or is gone.',
        lost: 'Only files uploaded after the last 4pm copy',
        notice: 'No',
        who: 'You, with your developer',
        steps: [
            'Open the Drive folder, then Insurance CRM (Premium) or Property CRM (Basic & Starter).',
            'Open the client’s folder: the client’s name followed by a short code.',
            'Download the file and send it to your developer, who puts it back in the same place so the case shows it again. For many files, they can bring them all back from Drive at once.',
        ],
        link: 'drive',
    },
    {
        key: 'gone',
        title: 'The Supabase project or account is gone',
        see: 'HUB won’t load at all, and Supabase shows the project deleted or the account can’t be opened.',
        lost: 'A lot: Supabase’s backups are deleted with the project',
        notice: 'Yes',
        who: 'Your developer',
        steps: [
            'Contact Supabase support straight away and ask whether the project can be recovered.',
            'Your developer builds a new database from HUB’s code and restores what is left: documents from Google Drive, an older full copy from 14 Dec 2026, and the Basic & Starter case sheet.',
            'Agents sign in again and re-enter recent work.',
        ],
        note: 'Very unlikely if the Supabase login is protected (two-step login, few owners, payment card up to date).',
    },
]

function ScenarioItem({ s, links }: { s: Scenario; links: { supabase: string | null; drive: string | null } }) {
    const [open, setOpen] = useState(false)
    const href = s.link ? links[s.link] : null
    return (
        <div className="rounded-xl border border-slate-200 bg-white">
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
                className="w-full min-h-11 px-4 py-3 flex items-start justify-between gap-3 text-left">
                <span>
                    <span className="block text-sm font-bold text-[#052d4a]">{s.title}</span>
                    <span className="block text-xs text-slate-500 mt-0.5">{s.see}</span>
                </span>
                <ChevronDown size={18} className={`shrink-0 mt-0.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div className="px-4 pb-4 space-y-3">
                    <dl className="grid gap-2 sm:grid-cols-3 text-xs">
                        <Fact label="Work lost">{s.lost}</Fact>
                        <Fact label="Agents notice?">{s.notice}</Fact>
                        <Fact label="Who does it">{s.who}</Fact>
                    </dl>
                    <ol className="text-sm text-slate-700 space-y-1.5 list-decimal pl-5">
                        {s.steps.map(step => <li key={step}>{step}</li>)}
                    </ol>
                    {s.note && <p className="text-xs text-slate-500">{s.note}</p>}
                    {href && <LinkButton href={href}>{s.link === 'drive' ? 'Open Drive folder' : 'Open Supabase backups'}</LinkButton>}
                </div>
            )}
        </div>
    )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="rounded-lg bg-slate-50 px-3 py-2">
            <dt className="font-semibold text-slate-500">{label}</dt>
            <dd className="text-slate-700 mt-0.5">{children}</dd>
        </div>
    )
}

const CHECKS = [
    'Admins and agents can sign in, and agents see only their own cases',
    'A few cases open with their details, follow-ups and documents',
    'The Rates page shows today’s SORA (if not: Admin → Rates → Refresh SORA)',
    'Earnings and Payouts totals look right',
    'Payouts and bank receipts made after the backup are recorded again (the money really moved)',
    'Rate updates made after the backup are published again',
    'Settings changed after the backup are changed again',
    'Anyone who signed up after the backup is invited again',
    'Agents know which day their work was restored to',
]

function Checklist() {
    const [done, setDone] = useState<Set<number>>(new Set())
    const toggle = (i: number) => setDone(d => { const n = new Set(d); if (n.has(i)) n.delete(i); else n.add(i); return n })
    return (
        <Panel title="After any restore, check these" subtitle={`${done.size} of ${CHECKS.length} done. Ticks aren’t saved.`}>
            <ul className="space-y-1">
                {CHECKS.map((c, i) => (
                    <li key={c}>
                        <label className="min-h-11 flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
                            <input type="checkbox" checked={done.has(i)} onChange={() => toggle(i)} className="h-5 w-5 accent-[#03a9e7] shrink-0" />
                            <span className={done.has(i) ? 'line-through text-slate-400' : ''}>{c}</span>
                        </label>
                    </li>
                ))}
            </ul>
        </Panel>
    )
}

