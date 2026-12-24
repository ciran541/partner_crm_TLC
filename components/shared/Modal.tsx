'use client'

import { X } from 'lucide-react'
import { ReactNode, useEffect, useId, useRef } from 'react'

interface ModalProps {
    title: string
    children: ReactNode
    onClose: () => void
    /** Width. Default 'md' (forms with a few fields); 'lg'/'xl' for wide forms and tables. */
    size?: 'md' | 'lg' | 'xl'
    /** 'right' = a panel on the right edge at full height (full width on a phone). */
    side?: 'center' | 'right'
    /** Extra buttons in the title bar, before Close. */
    actions?: ReactNode
}

const SIZE = { md: 'max-w-md', lg: 'max-w-2xl', xl: 'max-w-5xl' } as const

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'

/**
 * Shared Modal component.
 * Extracted from /dashboard/users/page.tsx for reuse across admin and property domains.
 */
export default function Modal({ title, children, onClose, size = 'md', side = 'center', actions }: ModalProps) {
    const dialogRef = useRef<HTMLDivElement>(null)
    const titleId = useId()
    // Read through a ref: a caller's new onClose on every render must not re-run the
    // effect below, which would pull the focus out of the box being typed in.
    const close = useRef(onClose)
    useEffect(() => { close.current = onClose })
    const panel = side === 'right'

    useEffect(() => {
        const previouslyFocused = document.activeElement as HTMLElement | null
        const dialog = dialogRef.current
        const firstFocusable = dialog?.querySelector<HTMLElement>(FOCUSABLE)
        firstFocusable?.focus()

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                close.current()
                return
            }
            if (e.key !== 'Tab' || !dialog) return

            const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
            if (focusable.length === 0) return
            const first = focusable[0]
            const last = focusable[focusable.length - 1]

            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault()
                last.focus()
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault()
                first.focus()
            }
        }

        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
            previouslyFocused?.focus()
        }
    }, [])

    return (
        <div className={`fixed inset-0 z-100 bg-[#052d4a]/40 flex ${panel ? 'justify-end' : 'backdrop-blur-sm items-center justify-center p-4'}`}
            onMouseDown={panel ? e => { if (e.target === e.currentTarget) onClose() } : undefined}>
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className={`bg-white shadow-2xl w-full ${SIZE[size]} overflow-hidden flex flex-col ${panel ? 'h-full' : 'rounded-2xl max-h-[92vh]'}`}
            >
                <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center gap-3 bg-slate-50/50 shrink-0">
                    <h3 id={titleId} className="text-lg font-bold text-[#052d4a] flex-1 min-w-0 wrap-anywhere">{title}</h3>
                    {actions}
                    <button
                        onClick={onClose}
                        aria-label="Close dialog"
                        className="p-1 hover:bg-slate-200 rounded-full transition-colors text-slate-400"
                    >
                        <X size={20} />
                    </button>
                </div>
                <div className="p-6 overflow-y-auto">{children}</div>
            </div>
        </div>
    )
}
