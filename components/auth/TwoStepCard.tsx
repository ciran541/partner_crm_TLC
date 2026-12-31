'use client'

import { useCallback, useEffect, useState } from 'react'
import { ShieldAlert, ShieldCheck, Smartphone, Trash2 } from 'lucide-react'
import { askConfirm } from '@/components/shared/ConfirmDialog'
import InlineAlert from '@/components/shared/InlineAlert'
import LoadFailed from '@/components/shared/LoadFailed'
import Modal from '@/components/shared/Modal'
import Skeleton from '@/components/shared/Skeleton'
import TwoStepSetup from '@/components/auth/TwoStepSetup'
import { removeTwoStepDevice, twoStepDevices, type TwoStepDevice } from '@/lib/auth/twoStepClient'
import { formatDate } from '@/lib/utils/formatDate'

/** Two-step login for the signed-in person: on or off, their devices, add and remove. Same card for every plan and for admins. */
export default function TwoStepCard({ compulsory = false }: { compulsory?: boolean }) {
    const [devices, setDevices] = useState<TwoStepDevice[] | null>(null)
    const [failed, setFailed] = useState(false)
    const [adding, setAdding] = useState(false)
    const [removing, setRemoving] = useState<string | null>(null)
    const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

    const load = useCallback(() => {
        twoStepDevices().then(d => { setDevices(d); setFailed(false) }).catch(() => setFailed(true))
    }, [])
    useEffect(() => { load() }, [load])

    const on = !!devices?.length
    const canRemove = (devices?.length ?? 0) > 1 || !compulsory

    const remove = async (d: TwoStepDevice) => {
        const last = devices?.length === 1
        if (!(await askConfirm({
            title: last ? 'Turn off two-step login?' : `Remove ${d.name}?`,
            message: last ? 'Your password alone will be enough to sign in again.' : 'Codes from this device will stop working.',
            confirmLabel: last ? 'Turn off' : 'Remove', tone: 'danger',
        }))) return
        setRemoving(d.id)
        try {
            await removeTwoStepDevice(d.id)
            setNotice({ type: 'success', message: last ? 'Two-step login is off.' : `${d.name} removed.` })
            load()
        } catch {
            setNotice({ type: 'error', message: 'Couldn’t remove it. Please try again.' })
        }
        setRemoving(null)
    }

    return (
        <section id="two-step" className="card p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex items-start gap-3">
                <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${on ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
                    {on ? <ShieldCheck size={17} /> : <ShieldAlert size={17} />}
                </span>
                <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-800">Two-step login{devices && <span className={on ? 'text-emerald-700' : 'text-amber-700'}>: {on ? 'on' : 'off'}</span>}</h2>
                    <p className="text-sm text-slate-500">After your password, HUB asks for a code from an app on your phone. A stolen password is then not enough to get in.</p>
                </div>
            </div>

            {notice && <InlineAlert type={notice.type} message={notice.message} onDismiss={() => setNotice(null)} />}
            {failed ? <LoadFailed message="Couldn’t load your devices." onRetry={load} /> : !devices ? <Skeleton height={56} radius={12} /> : (
                <>
                    {devices.map(d => (
                        <div key={d.id} className="flex items-center gap-3 rounded-xl border border-slate-200 px-4 min-h-14">
                            <Smartphone size={16} className="text-slate-400 shrink-0" />
                            <p className="flex-1 min-w-0 text-sm text-slate-800 font-medium">{d.name} <span className="font-normal text-slate-500">added {formatDate(d.addedAt)}</span></p>
                            {canRemove && (
                                <button type="button" onClick={() => remove(d)} disabled={removing !== null} aria-label={`Remove ${d.name}`}
                                    className="w-11 h-11 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50"><Trash2 size={16} /></button>
                            )}
                        </div>
                    ))}
                    {devices.length === 1 && <p className="text-sm text-slate-600">Add a second device too, so a lost phone doesn’t lock you out.</p>}
                    <button type="button" onClick={() => { setNotice(null); setAdding(true) }} className={`${on ? 'btn-outline' : 'btn-primary'} min-h-11 self-start`}>
                        {on ? 'Add another device' : 'Turn on two-step login'}
                    </button>
                </>
            )}

            {adding && (
                <Modal title={on ? 'Add another device' : 'Turn on two-step login'} onClose={() => setAdding(false)}>
                    <TwoStepSetup onDone={() => {
                        setAdding(false)
                        setNotice({ type: 'success', message: on ? 'Device added.' : 'Two-step login is on. Your other devices need to sign in again.' })
                        load()
                    }} />
                </Modal>
            )}
        </section>
    )
}
