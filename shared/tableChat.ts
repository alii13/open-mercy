/**
 * Typed table chat, shared by client and server. A message is plain text up
 * to TABLE_CHAT_MAX characters on one line; the server cleans every message
 * with cleanChatText before relaying it, so a client cannot send line breaks,
 * control characters or text past the limit to the rest of the table.
 */

export const TABLE_CHAT_MAX = 120

/** Control characters and the invisible ones that reorder or hide text. The
 *  zero-width joiner stays: it glues emoji like 👨‍👩‍👧 together. */
const HIDDEN = /(?!\u200d)[\p{Cc}\p{Cf}]/gu

export function cleanChatText(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const text = raw.replace(/\s+/g, ' ').replace(HIDDEN, '').replace(/ {2,}/g, ' ').trim()
    if (!text) return null
    const chars = Array.from(text)
    return chars.length > TABLE_CHAT_MAX ? chars.slice(0, TABLE_CHAT_MAX).join('').trimEnd() : text
}
