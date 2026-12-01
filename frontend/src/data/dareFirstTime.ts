/**
 * What a newcomer reads on a dare. The store apps never name another
 * company's game; this file holds only this line, so appCopy.spec.ts can
 * exempt it without exempting the dare's share messages.
 */
export function firstTimeLine(native: boolean): string {
  return native
    ? 'First time? Draws stack, and holding 25 cards knocks you out.'
    : 'First time? Open Mercy plays UNO with No Mercy rules: draws stack, and 25 cards knocks you out.'
}
