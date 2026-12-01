/**
 * A dare: a link to today's deal with the sender's score on it. The friend
 * plays the same shuffle (the deal is seeded by its date) and both see who won.
 *
 * Pure copy and comparison only, so it is testable without Supabase. The
 * lookup of the sender's score lives in dailyChallenge.ts.
 */

import { Capacitor } from '@capacitor/core'
import type { DailyRecord } from './dailyChallenge'

/** One run on a daily: the moves it took to clear it, or what ended it. */
export type DareRun = number | 'mercy' | 'bot'

export function runOf(rec: Pick<DailyRecord, 'result' | 'turns'>): DareRun {
    if (rec.result === 'won') return rec.turns
    return rec.result === 'eliminated' ? 'mercy' : 'bot'
}

/** A name for an all-caps title: wraps after an underscore rather than mid-word. */
export function shoutName(name: string): string {
    return name.toUpperCase().replace(/_/g, '_​')
}

function stoppedBy(run: 'mercy' | 'bot', who: string): string {
    return run === 'mercy' ? `Mercy got ${who}` : `Terminator beat ${who}`
}

/** The head-to-head, as the friend who took the dare reads it. */
export function dareVerdict(name: string, theirs: DareRun, mine: DareRun): { title: string; line: string } {
    const who = shoutName(name)
    if (typeof mine !== 'number' && typeof theirs !== 'number') {
        return {
            title: 'NOBODY CLEARED IT',
            line: mine === 'mercy' && theirs === 'mercy'
                ? "Mercy got you both. Tomorrow's deal is a new shuffle."
                : "Neither of you cleared it. Tomorrow's deal is a new shuffle.",
        }
    }
    if (typeof mine !== 'number') return { title: `${who} WINS THE DARE`, line: `${stoppedBy(mine, 'you')}. ${name} cleared it in ${theirs} moves.` }
    if (typeof theirs !== 'number') return { title: `YOU BEAT ${who}`, line: `You cleared it in ${mine} moves. ${stoppedBy(theirs, name)}.` }
    if (mine < theirs) return { title: `YOU BEAT ${who}`, line: `You cleared it in ${mine} moves. ${name} took ${theirs}.` }
    if (mine > theirs) return { title: `${who} WINS THE DARE`, line: `You cleared it in ${mine} moves. ${name} did it in ${theirs}.` }
    return { title: `TIED WITH ${who}`, line: `You both cleared it in ${mine} moves.` }
}

/** What the sender sends with the link. */
export function dareMessage(run: DareRun): string {
    if (typeof run === 'number') return `I cleared today's Open Mercy deal in ${run} moves. You get the same cards. Can you do it in fewer?`
    return run === 'mercy'
        ? "Mercy knocked me out of today's Open Mercy deal. You get the same cards. Can you clear it?"
        : "Terminator beat me on today's Open Mercy deal. You get the same cards. Can you clear it?"
}

/** The line under DARE A FRIEND on the sender's result screen. */
export function dareInvite(run: DareRun): string {
    if (typeof run === 'number') return `Same cards for them. They have to clear it in under ${run} moves.`
    return `${stoppedBy(run, 'you')}. See if a friend can clear these same cards.`
}

/** What the friend sends back, with their own link. */
export function replyMessage(theirs: DareRun, mine: DareRun): string {
    const deal = "today's Open Mercy deal"
    if (typeof mine !== 'number' && typeof theirs !== 'number') {
        return mine === 'mercy' && theirs === 'mercy'
            ? `Mercy got me too on ${deal}. Tomorrow's is a new shuffle.`
            : `Neither of us cleared ${deal}. Tomorrow's is a new shuffle.`
    }
    if (typeof mine !== 'number') return `${stoppedBy(mine, 'me')} on ${deal}. Your ${theirs} stands.`
    if (typeof theirs !== 'number') return `I cleared ${deal} in ${mine} moves. ${stoppedBy(theirs, 'you')}.`
    if (mine < theirs) return `I cleared ${deal} in ${mine} moves. You took ${theirs}.`
    if (mine > theirs) return `You win this one. I cleared ${deal} in ${mine} moves. You did it in ${theirs}.`
    return `We tied. I cleared ${deal} in ${mine} moves too.`
}

/**
 * Each device plays the deal for its own local date, so a link only deals the
 * sender's cards on that date. A reader in a time zone still on the day before
 * has to wait for their own midnight.
 */
export function dareTiming(linkDate: string, today: string): 'today' | 'ended' | 'ahead' {
    if (linkDate === today) return 'today'
    return linkDate < today ? 'ended' : 'ahead'
}

/** What a newcomer reads on a dare. The store apps never name another company's game. */
export function firstTimeLine(native: boolean): string {
    return native
        ? 'First time? Draws stack, and holding 25 cards knocks you out.'
        : 'First time? Open Mercy plays UNO with No Mercy rules: draws stack, and 25 cards knocks you out.'
}

export function dareLink(shareCode: string, date: string): string {
    return `https://open-mercy.com/d/${shareCode}/${date}`
}

/** A day's deal as the dare sheet shows it: "Nov 29". */
export function dealDateLabel(date: string): string {
    return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// The dare a player took, kept until that day's daily ends so a reload
// mid-game still finishes on the head-to-head.
const ACTIVE_KEY = 'uno_dare_v1'

export interface TakenDare {
    date: string
    code: string
    name: string
    uid: string | null
    /** Null when the sender's score had not saved yet; looked up again at the end. */
    run: DareRun | null
}

export function saveTakenDare(dare: TakenDare): void {
    try {
        localStorage.setItem(ACTIVE_KEY, JSON.stringify(dare))
    } catch { /* localStorage disabled or quota */ }
}

export function getTakenDare(date: string): TakenDare | null {
    try {
        const raw = localStorage.getItem(ACTIVE_KEY)
        if (!raw) return null
        const dare = JSON.parse(raw) as TakenDare
        return dare.date === date ? dare : null
    } catch {
        return null
    }
}

/**
 * Hands the message to the system share sheet, or copies it where there is
 * none (Firefox on desktop). The link rides inside the text: some apps drop a
 * separate url.
 */
export async function sendText(text: string): Promise<'shared' | 'copied' | null> {
    try {
        // The app builds run in a web view with no share sheet of its own
        // (Android's has none at all), so the native plugin opens the system one.
        if (Capacitor.isNativePlatform()) {
            const { Share } = await import('@capacitor/share')
            await Share.share({ text })
            return 'shared'
        }
        if (navigator.share) {
            await navigator.share({ text })
            return 'shared'
        }
        await navigator.clipboard.writeText(text)
        return 'copied'
    } catch {
        // Dismissed sheet or denied clipboard: nothing was sent.
        return null
    }
}
