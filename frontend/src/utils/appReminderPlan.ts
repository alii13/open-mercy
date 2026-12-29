/**
 * What the iPhone and Android apps will say to a player who does not come back, planned on
 * the phone after every finished game and every open (useReminders.ts). Pure.
 *
 * Each plan replaces the last one, so a reminder only fires if the player has
 * finished no game since. That is what makes "your streak ends at midnight"
 * true days after it was written, with no server involved.
 *
 *   days 1, 2, 3, 5, 7, 14, 30   one at the usual hour, then nothing until they play again
 *   a streak of 3+ on its last evening   one more, late
 *
 * The voice is the game's own: cards with opinions, and the bots from the
 * ladder (shared/engine/bot.ts) as its characters. A line may be silly, but it
 * may never claim something about the player or real people that is not so.
 */
import { liveStreak, shieldReady, type StreakState } from '@streak'
import { hasLastCall, LAST_CALL, reminderHour } from '@reminderHours'
import { nextDay, nudgeFor, type Wording } from '@nudge'
import type { DailyRecord } from './dailyChallenge'

export interface ReminderFacts {
    streak: StreakState
    /** Local hour, 0 to 23, that they usually play at. */
    hour: number
    /** The last daily deal played on this phone. */
    lastDeal: Pick<DailyRecord, 'date' | 'result'> | null
    /** Stable per phone, so players start the wording rotation at different points. */
    seed: string
    /** How each wording does against the others for its situation; 1 is average (supabase/app-reminders.sql). */
    scores?: Record<string, number>
    /** Wordings that went out on this phone lately. */
    recent?: string[]
    /** The last day a usual reminder went out on this phone. */
    sentOn?: string | null
}

export interface PlannedReminder {
    id: number
    at: Date
    title: string
    body: string
    variant: string
    /** The player's calendar day it goes out on, and how many days after their last game. */
    day: string
    daysAway: number
    late: boolean
}

/** Days since the last game. Further apart each time, and the last one says it is the last. */
const DAYS = [1, 2, 3, 5, 7, 14, 30]
/** Shorter streaks are not worth a second buzz in one day. */
const LAST_CALL_STREAK = 3
/** Someone with the app open right now does not need one this minute. */
const MARGIN_MS = 60_000

function at(day: string, hour: number, minute = 0): Date {
    return new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), hour, minute)
}

const YESTERDAYS_DEAL: Record<DailyRecord['result'], Wording[]> = {
    lost: [
        { variant: 'deal-lost-even', title: 'Get even today', body: 'Yesterday\'s deal beat you. Today\'s is a new shuffle.' },
        { variant: 'deal-lost-smug', title: 'Yesterday\'s deal is still smug', body: 'Today\'s is a new shuffle. Go wipe that smile off.' },
        { variant: 'deal-lost-clean', title: 'New shuffle, clean slate', body: 'We won\'t mention yesterday again. Promise.' },
    ],
    eliminated: [
        { variant: 'deal-out-mercy', title: 'Mercy got you yesterday', body: 'New shuffle today. Stay under 25 cards this time.' },
        { variant: 'deal-out-count', title: '25 cards. We counted.', body: 'That\'s what knocks you out. New shuffle today, fewer cards maybe.' },
        { variant: 'deal-out-back', title: 'Yesterday\'s deal showed no mercy', body: 'Today\'s is a new shuffle. Return the favor.' },
    ],
    won: [
        { variant: 'deal-won-two', title: 'You beat yesterday\'s deal', body: 'Today\'s took it personally. Make it two in a row.' },
        { variant: 'deal-won-luck', title: 'Skill or luck?', body: 'You beat yesterday\'s deal. Today\'s will settle it.' },
        { variant: 'deal-won-scrap', title: 'Scrap says yesterday was a fluke', body: 'You beat the deal. Do it again and Scrap has to be quiet.' },
    ],
}

/** For someone with no streak to protect, by days since their last game. */
const AWAY: Record<number, Wording[]> = {
    1: [
        { variant: 'first-scrap', title: 'Scrap says you won\'t come back', body: 'One game today proves Scrap wrong.' },
        { variant: 'first-deck', title: 'The deck was talking about you', body: 'It wants day 2. One game makes it a streak.' },
        { variant: 'first-four', title: '+4 reasons to play today', body: 'Okay, it\'s one reason: a fresh shuffle.' },
        { variant: 'first-marla', title: 'Marla is holding a +10 for you', body: 'So thoughtful. Come and collect.' },
        { variant: 'first-skip', title: 'Don\'t play a Skip on us today', body: 'You played yesterday. One game makes it 2 days in a row.' },
    ],
    5: [
        { variant: 'away-vera', title: 'Vera asked where you are', body: 'Vera never asks about anyone. One quick game?' },
        { variant: 'away-seat', title: 'Rook is eyeing your seat', body: 'We said it\'s taken. Hurry up and make that true.' },
        { variant: 'away-awkward', title: 'This is getting awkward', body: 'The cards keep asking about you. We\'re out of excuses.' },
        { variant: 'away-mercy', title: 'You forgot to call Mercy. And us.', body: 'One game and all is forgiven. Almost.' },
    ],
    7: [
        { variant: 'week-fine', title: 'A week. We\'re fine. Totally fine.', body: 'Scrap cried a little. One game would help.' },
        { variant: 'week-missing', title: 'Missing: one card player', body: 'Last seen a week ago. Reward: a fresh deal.' },
        { variant: 'week-rusty', title: 'Bet you\'re rusty by now', body: 'A week off will do that. Today\'s deal can tell.' },
    ],
    14: [
        { variant: 'fortnight-scrap', title: 'Scrap got good. Okay, better.', body: 'Two weeks of practice. Come and check.' },
        { variant: 'fortnight-remember', title: 'Remember us? Cards, chaos, no mercy', body: 'It\'s been two weeks. One for old times\' sake?' },
        { variant: 'fortnight-dust', title: 'There\'s dust on your cards', body: 'Two weeks of it. One game shakes it off.' },
    ],
    30: [
        { variant: 'goodbye-mercy', title: 'Fine. We\'ll show you some mercy', body: 'This is our last reminder. Come back whenever you like.' },
        { variant: 'goodbye-hint', title: 'Okay, we can take a hint', body: 'No more reminders after this one. Your seat is still here.' },
    ],
}
AWAY[2] = AWAY[3] = [
    { variant: 'cold-skip', title: 'Did someone play a Skip on you?', body: 'You missed a turn. It\'s yours again.' },
    { variant: 'cold-scrap', title: 'Scrap is practicing without you', body: 'It isn\'t helping. Come and win one.' },
    { variant: 'cold-turn', title: 'Psst. It\'s your turn', body: 'Today\'s deal is shuffled and staring at the door.' },
    { variant: 'cold-reverse', title: 'Play a Reverse and come back', body: 'Today\'s deal is ready. You get one shot at it.' },
    { variant: 'cold-kobra', title: 'Kobra thinks you\'re scared', body: 'One game clears your name.' },
    { variant: 'cold-shuffle', title: 'We shuffled. Then we waited.', body: 'Then we shuffled again. Please come and play.' },
]

/** Extra lines for the streak situations in shared/nudge.ts, by the first word of their ids. */
const streakExtras = (n: number): Record<string, Wording[]> => ({
    keep: [
        { variant: 'keep-scrap', title: `Scrap bet against day ${n + 1}`, body: 'One game today and Scrap pays up.' },
        { variant: 'keep-showoff', title: `${n} days in a row. Show-off.`, body: `Go on then, make it ${n + 1}.` },
    ],
    end: [
        { variant: 'end-marla', title: `Marla wants your ${n}-day streak gone`, body: 'It ends at midnight unless you play one game.' },
        { variant: 'end-card', title: `Your ${n}-day streak is on its last card`, body: 'Play one game before midnight to save it.' },
    ],
    shield: [
        { variant: 'shield-arms', title: '🛡️ Your shield\'s arms are tired', body: `It can't hold your ${n}-day streak past midnight. One game can.` },
    ],
})

const lastCalls = (n: number): Wording[] => [
    { variant: 'last-hours', title: `⏳ Under 3 hours left on your ${n}-day streak`, body: 'One game before midnight keeps it.' },
    { variant: 'last-call', title: `Last call for your ${n}-day streak`, body: 'It resets at midnight. One quick game saves it.' },
    { variant: 'last-brush', title: 'Put the toothbrush down', body: `Your ${n}-day streak ends at midnight. One quick game first.` },
    { variant: 'last-pillow', title: `${n} days, and you're going to bed?`, body: 'The streak ends at midnight. One game, then sleep.' },
]

/** A number in (0, 1) that is always the same for the same text. */
function fixedRandom(text: string): number {
    let h = 2166136261
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return (((h ^ (h >>> 16)) >>> 0) + 0.5) / 4294967296
}

/**
 * Better wordings come up more often, but never always: the rest have to keep
 * going out to be measured, and a wording seen lately works less well anyway
 * (Duolingo's paper, see shared/nudge.ts). Squaring the score makes one that is
 * 1.5 times as good come up about twice as often; anything steeper mostly
 * follows luck at a few hundred reminders a month. The draw is fixed by phone
 * and day, so planning again the same day does not reshuffle the words.
 */
function chooser(f: ReminderFacts, used: Set<string>, day: string) {
    return (options: Wording[]): Wording => {
        const fresh = options.filter(o => !used.has(o.variant))
        const draw = (o: Wording) => {
            const score = Math.min(Math.max(f.scores?.[o.variant] ?? 1, 0.5), 2)
            return Math.log(fixedRandom(`${f.seed}|${day}|${o.variant}`)) / score ** 2
        }
        return (fresh.length ? fresh : options).reduce((best, o) => (draw(o) > draw(best) ? o : best))
    }
}

export function planReminders(f: ReminderFacts, now: Date): PlannedReminder[] {
    const { lastPlayed } = f.streak
    if (!lastPlayed) return []
    const hour = reminderHour(f.hour)
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    const plan: PlannedReminder[] = []
    const used = new Set(f.recent)
    const add = (gap: number, day: string, late: boolean, when: Date, w: Wording) => {
        used.add(w.variant)
        plan.push({ id: gap * 10 + Number(late), at: when, title: w.title, body: w.body, variant: w.variant, day, daysAway: gap, late })
    }

    let day = lastPlayed
    for (let gap = 1; gap <= DAYS[DAYS.length - 1]!; gap++) {
        day = nextDay(day)
        if (!DAYS.includes(gap)) continue
        const live = liveStreak(f.streak, day)
        const choose = chooser(f, used, day)
        let words: Wording | null
        if (live.streak >= 2) {
            words = nudgeFor({
                endpoint: f.seed, tz, play_hour: hour, streak: f.streak.streak, last_played: lastPlayed,
                shield_used_on: f.streak.shieldUsedOn, last_sent_on: null,
            }, at(day, hour), null, options => choose([...options, ...streakExtras(live.streak)[options[0]!.variant.split('-')[0]!] ?? []]))
        } else if (gap === 1 && f.lastDeal?.date === lastPlayed) words = choose(YESTERDAYS_DEAL[f.lastDeal.result])
        else words = choose(AWAY[gap]!)
        // The usual hour can move later the same day, which must not buzz twice.
        if (words && day !== f.sentOn) add(gap, day, false, at(day, hour), words)

        // Missing today ends it, unless the shield would carry it to tomorrow.
        const endsTonight = live.streak >= LAST_CALL_STREAK && (live.holding || !shieldReady(f.streak, nextDay(day)))
        if (endsTonight && hasLastCall(hour)) add(gap, day, true, at(day, LAST_CALL.hour, LAST_CALL.minute), choose(lastCalls(live.streak)))
    }
    return plan.filter(r => r.at.getTime() - now.getTime() > MARGIN_MS)
}
