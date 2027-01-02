const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const MAX_LOAN_DAYS = 30;

/** "YYYY-MM-DD" */
export function isValidDate(s: string): boolean {
    if (!DATE_RE.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Today's date in UTC as "YYYY-MM-DD". */
export function todayUTC(): string {
    return new Date().toISOString().slice(0, 10);
}

/** Number of days in an inclusive range (Jan 5–Jan 7 = 3). */
export function daysInclusive(start: string, end: string): number {
    const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`);
    return Math.round(ms / 86_400_000) + 1;
}

/** Two inclusive date ranges overlap? */
export function rangesOverlap(
    aStart: string,
    aEnd: string,
    bStart: string,
    bEnd: string
): boolean {
    return aStart <= bEnd && bStart <= aEnd;
}