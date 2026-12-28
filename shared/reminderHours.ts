/**
 * When a daily reminder may go out, local time. Apart from the wording
 * (nudge.ts) so the result screen can show the hour without loading it.
 */

/** The send window: 09:00 to 21:59. */
export const FIRST_HOUR = 9
export const LAST_HOUR = 21

/** The iPhone app's second reminder, on an evening a streak is about to end. */
export const LAST_CALL = { hour: 21, minute: 30 }

/** The hour a reminder goes out for someone who plays at `hour`. After midnight counts as the night before. */
export function reminderHour(hour: number): number {
    if (hour < 5) return LAST_HOUR
    return Math.min(Math.max(hour, FIRST_HOUR), LAST_HOUR)
}

/** Closer than three hours to the usual reminder, the last call would only repeat it. */
export function hasLastCall(hour: number): boolean {
    return LAST_CALL.hour - hour >= 3
}
