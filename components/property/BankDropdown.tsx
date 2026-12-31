'use client'

import { useBanks } from '@/lib/property/banks'
import { FieldError, Select } from '@/components/property/formFields'

export default function BankDropdown({ value, onChange, error, optional = false }: {
    value: string; onChange: (bankId: string) => void; error?: string; optional?: boolean
}) {
    const { banks, loaded, failed, retry } = useBanks()
    return (
        <>
            <Select value={value} onChange={onChange} disabled={!loaded} hasError={!!error} label="Bank">
                <option value="">{loaded ? `Select a bank${optional ? ' (optional)' : ''}` : failed ? 'Couldn’t load banks' : 'Loading banks…'}</option>
                {banks.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
            {failed && (
                <button type="button" onClick={retry} className="mt-1 min-h-8 text-xs font-semibold text-red-600 underline">
                    Couldn’t load the bank list · Try again
                </button>
            )}
            {error && <FieldError>{error}</FieldError>}
        </>
    )
}
