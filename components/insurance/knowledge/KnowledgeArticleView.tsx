import { KnowledgeArticle } from '@/lib/types/knowledge'
import { officialName } from '@/lib/insurance/officialName'
import { TriangleAlert } from 'lucide-react'

/** "28 Nov 2026" from a stored YYYY-MM-DD (read as a date, so no timezone shift). */
function checkedDate(d: string): string {
    const [y, m, day] = d.split('-').map(Number)
    if (!y || !m || !day) return d
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/**
 * Where an article's answer came from and when TLC checked it. Agents see
 * "Checked by TLC", not the admin's name: the answer is the company's, and
 * the name stays on the admin screens (editor, review list).
 */
export function ArticleSource({ article: a }: { article: Pick<KnowledgeArticle, 'source' | 'checked_by' | 'checked_on'> }) {
    if (!a.source && !a.checked_on) return null
    const link = a.source && URL.canParse(a.source) && /^https?:/.test(a.source) ? a.source : null
    const agency = officialName(link)
    return (
        <p className="text-xs text-slate-500 mt-3 wrap-break-word">
            {agency && link && <>TLC guidance, based on <a href={link} target="_blank" rel="noopener noreferrer" className="text-[#0369a1] underline">{agency}</a></>}
            {a.source && !agency && <>Source: {link
                ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-[#0369a1] underline">{new URL(link).hostname.replace(/^www\./, '')}</a>
                : a.source}</>}
            {a.source && a.checked_on && ' · '}
            {a.checked_on && <>Checked by TLC on {checkedDate(a.checked_on)}</>}
        </p>
    )
}

/** The rules page behind this answer changed and TLC hasn't checked it since. Shown above the answer, never after it. */
export function PageChanged({ article: a }: { article: Pick<KnowledgeArticle, 'source' | 'source_changed_at'> }) {
    if (!a.source_changed_at) return null
    // The day in Singapore, not UTC.
    const day = new Date(Date.parse(a.source_changed_at) + 8 * 3_600_000).toISOString().slice(0, 10)
    const link = a.source?.match(/https?:\/\/[^\s,;]+/)?.[0]
    const name = officialName(link) ?? 'official'
    return (
        <p className="flex gap-2 text-sm rounded-lg bg-amber-50 text-amber-900 px-3 py-2 mb-3">
            <TriangleAlert size={16} className="shrink-0 mt-0.5" />
            <span>The {name} page behind this changed on {checkedDate(day)} and TLC is checking it again. Confirm the figures{' '}
                {link ? <a href={link} target="_blank" rel="noopener noreferrer" className="font-semibold underline">on the {name} page</a> : 'on the official page'} before you quote them.</span>
        </p>
    )
}

export default function KnowledgeArticleView({ article }: { article: Pick<KnowledgeArticle, 'title' | 'content' | 'source' | 'checked_by' | 'checked_on' | 'source_changed_at'> }) {
    return (
        <div>
            <p className="text-sm font-semibold text-slate-800">{article.title}</p>
            <div className="mt-2"><PageChanged article={article} /></div>
            <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">{article.content}</p>
            <ArticleSource article={article} />
        </div>
    )
}
