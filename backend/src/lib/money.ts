// Money is stored as dollars with two decimals. Binary floating point cannot hold most cent values exactly
// (0.1 + 0.2 = 0.30000000000000004), so every calculation here is done in whole cents and converted back once.

// Dollars -> whole cents. toFixed rounds the decimal value, so 1.005 becomes 101, not 100.
export function toCents(amount: number): number {
    if (!Number.isFinite(amount)) return 0;
    return Math.round(Number((amount * 100).toFixed(4)));
}

// A dollar amount rounded to the cent
export function money(amount: number): number {
    return toCents(amount) / 100;
}

// Adds dollar amounts without accumulating floating-point error
export function sumMoney(amounts: (number | null | undefined)[]): number {
    return amounts.reduce((cents: number, a) => cents + toCents(a ?? 0), 0) / 100;
}

// `percent` % of a dollar amount, rounded to the cent
export function percentOf(amount: number, percent: number): number {
    return Math.round(Number((toCents(amount) * percent / 100).toFixed(4))) / 100;
}

// Splits a dollar amount by percentage shares so the parts always add up to the amount exactly:
// each part is rounded down to the cent and the leftover cents go to the largest remainders (ties: earlier part first).
export function splitMoney(amount: number, shares: number[]): number[] {
    const total = toCents(amount);
    const sum = shares.reduce((s, n) => s + n, 0);
    if (sum <= 0) return shares.map(() => 0);
    const exact = shares.map(s => total * s / sum);
    const parts = exact.map(Math.floor);
    let left = total - parts.reduce((s, n) => s + n, 0);
    const order = exact.map((x, i) => ({ i, rem: x - Math.floor(x) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
    for (const o of order) { if (left <= 0) break; parts[o.i]++; left--; }
    return parts.map(c => c / 100);
}
