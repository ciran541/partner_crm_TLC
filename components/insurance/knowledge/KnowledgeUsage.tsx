'use client'

import { useState } from 'react'
import Skeleton from '@/components/shared/Skeleton'
import { day, Empty, ErrorBox, Panel, Tile, useGet } from '@/components/admin/ui'
import { ASK_KINDS, KIND_LABEL, usageTotals, type UsageSummary } from '@/lib/insurance/knowledgeUsage'

/** Admin: how much agents use Knowledge, and what kind of answer they get. */
export default function KnowledgeUsage() {
    const [days, setDays] = useState(30)
    const { data, error } = useGet<UsageSummary>(`/api/admin/knowledge/usage?days=${days}`)
    const t = data && usageTotals(data.kinds)
    const pct = (g: { share: number | null }) => (g.share === null ? '–' : `${g.share}%`)

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600">Agents&apos; questions, by the answer they got. These totals don&apos;t show who asked, and leave out admins&apos; own questions.</p>
                <div className="inline-flex gap-1 p-1 rounded-xl bg-slate-100">
                    {[30, 90].map(d => (
                        <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}
                            className={`min-h-11 px-4 rounded-lg text-sm font-semibold ${days === d ? 'bg-white text-[#052d4a] shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{d} days</button>
                    ))}
                </div>
            </div>

            {error ? <ErrorBox message={error} /> : !data || !t ? <><Skeleton height={96} radius={14} /><Skeleton height={260} radius={14} /></> : t.total === 0 ? (
                <Panel title={`Last ${days} days`}><Empty>{data.since ? 'No agent asked anything in this period.' : 'No questions counted yet. Counting starts with the next question an agent asks.'}</Empty></Panel>
            ) : (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <Tile label="Questions asked" value={String(t.total)} sub={data.since && `Counting since ${day(data.since)}`} />
                        <Tile label="Answered instantly" value={pct(t.instant)} sub={`${t.instant.count} by an article, calculator or live data`} />
                        <Tile label="Answered by AI" value={pct(t.ai)} sub={`${t.ai.count} from several articles`} />
                        <Tile label="No real answer" value={pct(t.unanswered)} tone={t.unanswered.count ? 'warn' : undefined} sub={`${t.unanswered.count}, listed under Not covered`} />
                    </div>
                    <div className="grid lg:grid-cols-2 gap-4 items-start">
                        <Panel title="What answered them">
                            <ul className="space-y-3">
                                {ASK_KINDS.map(k => {
                                    const n = data.kinds[k] ?? 0
                                    return (
                                        <li key={k}>
                                            <p className="flex justify-between gap-3 text-sm text-slate-700"><span>{KIND_LABEL[k]}</span><b className="tabular-nums">{n}</b></p>
                                            <div className="h-2 mt-1 rounded-full bg-slate-100 overflow-hidden"><div className={`h-full rounded-full ${k === 'related' || k === 'none' ? 'bg-amber-400' : 'bg-[#03a9e7]'}`} style={{ width: `${(n / t.total) * 100}%` }} /></div>
                                        </li>
                                    )
                                })}
                            </ul>
                        </Panel>
                        <Panel title="Most used articles" subtitle={`${data.unused} of ${data.live} live articles weren't shown as the answer in this period.`}>
                            {data.top.length === 0 ? <Empty>No article answered a question on its own.</Empty> : (
                                <ol className="divide-y divide-slate-100 -my-2">
                                    {data.top.map(a => <li key={a.id} className="py-2.5 flex justify-between gap-3 text-sm text-slate-700"><span>{a.title}</span><b className="tabular-nums">{a.asks}</b></li>)}
                                </ol>
                            )}
                        </Panel>
                    </div>
                </>
            )}
        </div>
    )
}
