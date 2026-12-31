import { describe, expect, it } from 'vitest'
import { caretAfter, cleanNumber, groupNumber } from '../numberInput'

describe('cleanNumber', () => {
    it('keeps the decimals', () => {
        expect(cleanNumber('500000.50')).toBe('500000.50')
        expect(cleanNumber('S$1,250,000.5')).toBe('1250000.5')
        expect(cleanNumber('500000.')).toBe('500000.')
        expect(cleanNumber('.5')).toBe('0.5')
    })
    it('allows one decimal point and no more decimals than the field takes', () => {
        expect(cleanNumber('1.2.3')).toBe('1.23')
        expect(cleanNumber('2.12345', 4)).toBe('2.1234')
        expect(cleanNumber('20.5', 0)).toBe('20')
    })
    it('drops letters, signs and leading zeros', () => {
        expect(cleanNumber('-5e3')).toBe('53')
        expect(cleanNumber('0500')).toBe('500')
        expect(cleanNumber('0')).toBe('0')
        expect(cleanNumber('abc')).toBe('')
    })
})

describe('groupNumber', () => {
    it('adds commas to the whole part only', () => {
        expect(groupNumber('1250000.5678')).toBe('1,250,000.5678')
        expect(groupNumber('500000.')).toBe('500,000.')
        expect(groupNumber('999')).toBe('999')
        expect(groupNumber('')).toBe('')
    })
    it('comes back unchanged through cleanNumber', () => {
        for (const v of ['1', '1000', '500000.5', '12345678.90']) expect(cleanNumber(groupNumber(v))).toBe(v)
    })
})

describe('caretAfter', () => {
    it('stays after the same digits', () => {
        expect(caretAfter('1,234', 1)).toBe(1)
        expect(caretAfter('1,234', 2)).toBe(3)
        expect(caretAfter('1,234', 4)).toBe(5)
        expect(caretAfter('12', 9)).toBe(2)
    })
})
