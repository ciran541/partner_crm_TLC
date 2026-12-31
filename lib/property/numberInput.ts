/**
 * Number fields on the case forms. The form keeps the plain number as text
 * ("500000.5") and only the screen shows commas ("500,000.5"), so nothing that
 * reads the form has to know about them. Decimals are kept: a loan of
 * 500000.50 must never turn into 50000050.
 */

/** What was typed or pasted → digits and at most one decimal point. */
export function cleanNumber(typed: string, decimals = 2): string {
    const [whole, ...rest] = typed.replace(/[^\d.]/g, '').split('.')
    const int = whole.replace(/^0+(?=\d)/, '')
    if (!rest.length || decimals === 0) return int
    return `${int || '0'}.${rest.join('').slice(0, decimals)}`
}

/** "500000.5" → "500,000.5". Leaves a half-typed "500000." alone. */
export function groupNumber(plain: string): string {
    const [int, ...rest] = plain.split('.')
    return [int.replace(/\B(?=(\d{3})+(?!\d))/g, ','), ...rest].join('.')
}

/** How far into the shown text the caret goes so it stays after the same digits when commas move. */
export function caretAfter(shown: string, characters: number): number {
    let seen = 0
    for (let i = 0; i < shown.length; i++) {
        if (seen === characters) return i
        if (shown[i] !== ',') seen++
    }
    return shown.length
}
