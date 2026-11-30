import { describe, it, expect } from 'vitest'
import { DEFAULT_SUBMISSION, bankSubmissionMode, submissionChecklist } from '@/lib/insurance/bankSubmission'
import { refiNextActions } from '@/lib/insurance/refiRemarks'
import { nextActions } from '@/lib/insurance/purchaseRemarks'
import { DEFAULT_SETTINGS, applySettingsPatch, parseSettings, settingChanges, type OrgSettings } from '@/lib/settings/schema'

// Step 5 (2026-11-30): which bank takes a digital application, and the digital
// submission steps, became a company setting. TLC's setup is the default and
// must give exactly the checklist agents saw before.

const ok = (r: OrgSettings | string): OrgSettings => { if (typeof r === 'string') throw new Error(r); return r }

describe('defaults = the checklist agents saw before', () => {
    it('word for word, bank name filled in', () => {
        expect(submissionChecklist('OCBC')).toEqual([
            'OCBC banker will be in touch and email you the digital application link',
            'Upon completion of the application, allow ~5 working days for loan approval',
            "After accepting the Letter of Offer, choose a law firm on OCBC's panel",
            'The law firm handles the conveyancing and disbursement of the loan from there',
        ])
        expect(submissionChecklist('DBS')).toBeNull()
        expect(submissionChecklist('CIMB')).toBeNull()
        expect(DEFAULT_SETTINGS.submission).toEqual(DEFAULT_SUBMISSION)
    })
})

describe("a company's own setup", () => {
    const own = ok(applySettingsPatch(DEFAULT_SETTINGS, {
        submission: { modes: { ...DEFAULT_SUBMISSION.modes, dbs: 'digital', ocbc: 'manual' }, digitalSteps: ['Ask {bank} for the link', 'Chase approval'] },
    })).submission

    it('decides who is digital and what the steps say', () => {
        expect(bankSubmissionMode('DBS', own)).toBe('digital')
        expect(submissionChecklist('POSB', own)).toEqual(['Ask POSB for the link', 'Chase approval'])
        expect(submissionChecklist('OCBC', own)).toBeNull()
    })
    it('reaches the workflow next steps', () => {
        expect(refiNextActions({ selectedBank: 'DBS', submission: own })[0]).toBe('Ask DBS for the link')
        expect(nextActions('hdb' as Parameters<typeof nextActions>[0], { selectedBank: 'DBS', submission: own })[1]).toBe('Chase approval')
        // Without a pick, the usual advisory steps.
        expect(refiNextActions({ submission: own })[0]).not.toBe('Ask DBS for the link')
    })
    it('is described in the Audit Log', () => {
        const labels = settingChanges(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, submission: own }).map(c => `${c.label}: ${c.from} → ${c.to}`)
        expect(labels).toContain('Application at DBS: Manual → Digital')
        expect(labels).toContain('Application at OCBC: Digital → Manual')
        expect(labels.some(l => l.startsWith('Digital submission steps'))).toBe(true)
    })
})

describe('validation', () => {
    const base = DEFAULT_SUBMISSION
    it('refuses what would break the checklist', () => {
        expect(applySettingsPatch(DEFAULT_SETTINGS, { submission: { modes: base.modes, digitalSteps: [] } })).toMatch(/between 1 and/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { submission: { modes: base.modes, digitalSteps: ['  '] } })).toMatch(/empty/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { submission: { modes: base.modes, digitalSteps: ['Call {client}'] } })).toMatch(/\{client\}/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { submission: { modes: { ocbc: 'online' }, digitalSteps: base.digitalSteps } })).toMatch(/Digital, Manual or Not decided/)
        expect(applySettingsPatch(DEFAULT_SETTINGS, { submission: { modes: { 'Bad Key': 'digital' }, digitalSteps: base.digitalSteps } })).toMatch(/Unknown bank/)
    })
    it('a damaged stored value falls back to the default', () => {
        expect(parseSettings({ submission: { modes: { ocbc: 'x' }, digitalSteps: 'nope' } }).submission).toEqual(DEFAULT_SUBMISSION)
    })
})
