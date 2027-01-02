import { fail } from "./errors";

/** Trim text and enforce length limits. */
export function cleanText(
    value: string,
    field: string,
    { min = 1, max }: { min?: number; max: number }
): string {
    const v = value.trim();
    if (v.length < min) fail("INVALID_INPUT", `${field} is required.`);
    if (v.length > max)
        fail("INVALID_INPUT", `${field} must be at most ${max} characters.`);
    return v;
}