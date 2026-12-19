import { quickChatPhrase } from '../../shared/quickChat'
import { cleanChatText } from '../../shared/tableChat'
import type { ServerMsg } from './protocol'

/** A relayed message a later reply can quote. */
export interface RecentChat {
    id: string
    userId: string
    phraseId?: string
    text?: string
}

/** How many past messages a reply can quote; older ones go out as plain messages. */
const RECENT_MAX = 50

type ChatFrame = Extract<ServerMsg, { t: 'chat' }>

/**
 * The frame to relay for one incoming chat message, or null to refuse it.
 * Typed text wins over a phrase id; either way only cleaned text or a
 * canonical catalog id goes out, never the raw payload. Appends the message
 * to `recent` so replies can quote it.
 */
export function chatFrame(msg: { phraseId?: unknown; text?: unknown; replyTo?: unknown }, userId: string, recent: RecentChat[], nextId: () => string): ChatFrame | null {
    const text = msg.text === undefined ? null : cleanChatText(msg.text)
    const phrase = text === null && msg.text === undefined ? quickChatPhrase(String(msg.phraseId)) : null
    if (text === null && !phrase) return null
    const entry: RecentChat = text !== null ? { id: nextId(), userId, text } : { id: nextId(), userId, phraseId: phrase!.id }
    const quoted = msg.replyTo === undefined ? undefined : recent.find(m => m.id === String(msg.replyTo))
    recent.push(entry)
    if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX)
    return { t: 'chat', ...entry, ...(quoted ? { reply: { ...quoted } } : {}) }
}
