/**
 * Regression tests for single-player engine soft-locks and rematch leaks.
 * Each test pins a specific bug fixed in the 2026-06 bug sweep so a future
 * refactor can't silently reintroduce it.
 */

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

const { getSession, rpc } = vi.hoisted(() => ({
    getSession: vi.fn(async (): Promise<{ data: { session: { user: { id: string } } | null } }> => ({ data: { session: null } })),
    rpc: vi.fn(async () => ({ data: null, error: null })),
}))

vi.mock('../../lib/supabase', () => ({
    supabase: {
        auth: { getSession },
        rpc,
        from: () => {
            throw new Error('unexpected supabase call in single-player test')
        },
    },
}))

vi.mock('../../composables/useSoundEffects', () => ({
    soundEffects: new Proxy({}, { get: () => () => undefined }),
}))

const { track } = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('../../utils/analytics', () => ({ track, trackScreen: vi.fn() }))

import { useGameStore } from '../gameStore'
import type { Card, Player } from '../../types/card'

function makePlayer(id: string, name: string, hand: Card[] = []): Player {
    return { id, name, hand, isEliminated: false, isBot: false, score: 0 }
}

const red5: Card = { id: 'c-red-5', color: 'red', type: 'number', value: 5 }

beforeEach(() => {
    setActivePinia(createPinia())
    track.mockClear()
    rpc.mockClear()
})

afterEach(() => {
    vi.useRealTimers()
})

describe('roulette draw with an exhausted deck', () => {
    it('ends the turn instead of spinning forever when nothing can be drawn', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        store.players = [makePlayer('p-0', 'You'), makePlayer('p-1', 'Friend')]
        store.gameState = 'PLAYING'
        // Deck empty + single-card discard means reshuffleDeck refuses, so
        // every draw returns undefined — the pre-fix loop respawned itself
        // via setTimeout forever in ROULETTE_DRAWING.
        store.deck = []
        store.discardPile = [red5]
        store.currentPlayerIndex = 1
        store.turnState = 'ROULETTE_DRAWING'
        store.rouletteTargetColor = 'blue'
        store.actionInProgress = true

        store.executeRouletteDraw()

        expect(store.turnState).toBe('WAITING_FOR_ACTION')
        expect(store.currentPlayerIndex).toBe(0)
        expect(store.actionInProgress).toBe(false)
        // No respawned roulette tick waiting to fire.
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('draw until playable at the mercy limit', () => {
    it('passes the turn when the drawn card is playable but eliminates the drawer', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        const filler = (i: number): Card => ({ id: `h-${i}`, color: 'blue', type: 'number', value: 1 })
        store.players = [
            makePlayer('p-0', 'You', [red5]),
            makePlayer('p-1', 'Full', Array.from({ length: 24 }, (_, i) => filler(i))),
            makePlayer('p-2', 'Third', [red5]),
        ]
        store.gameState = 'PLAYING'
        store.discardPile = [{ id: 'top', color: 'red', type: 'number', value: 9 }]
        store.currentColor = 'red'
        store.deck = [{ id: 'red-2', color: 'red', type: 'number', value: 2 }]
        store.currentPlayerIndex = 1
        store.turnState = 'WAITING_FOR_ACTION'

        store.drawCardsForCurrentPlayer()
        vi.runAllTimers()

        expect(store.players[1]!.isEliminated).toBe(true)
        expect(store.gameState).toBe('PLAYING')
        expect(store.currentPlayerIndex).toBe(2)
        expect(store.actionInProgress).toBe(false)
    })
})

describe('rules a player starts on', () => {
    const stored = new Map<string, string>()
    beforeEach(() => {
        stored.clear()
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => stored.get(k) ?? null,
            setItem: (k: string, v: string) => { stored.set(k, v) },
            removeItem: (k: string) => { stored.delete(k) },
        })
    })
    afterEach(() => vi.unstubAllGlobals())

    it('is House for a player who has never picked', () => {
        setActivePinia(createPinia())
        expect(useGameStore().stackingMode).toBe('house')
    })

    it("keeps a player's own pick", () => {
        stored.set('uno_stacking_mode', 'official')
        setActivePinia(createPinia())
        expect(useGameStore().stackingMode).toBe('official')
    })

    it("plays the daily on Official without touching the player's saved pick", () => {
        stored.set('uno_stacking_mode', 'house')
        setActivePinia(createPinia())
        const store = useGameStore()

        store.initializeGame(['You', 'Terminator'], 'official', { dailySeed: '2026-08-10' })

        expect(store.stackingMode).toBe('official')
        expect(store.preferredStackingMode).toBe('house')
        expect(stored.get('uno_stacking_mode')).toBe('house')
    })
})

describe('initializeGame', () => {
    it('clears in-flight flags leaked from the previous game', () => {
        const store = useGameStore()
        store.actionInProgress = true
        store.suppressDiscardSlam = true
        store.pendingDealCard = { playerId: 'p-0', card: red5 }
        store.pendingDiscardAllCards = [red5]
        store.pendingDrawnWildCard = red5

        store.initializeGame(['You', 'Bot'])

        expect(store.actionInProgress).toBe(false)
        expect(store.suppressDiscardSlam).toBe(false)
        expect(store.pendingDealCard).toBeNull()
        expect(store.pendingDiscardAllCards).toEqual([])
        expect(store.pendingDrawnWildCard).toBeNull()
    })
})

describe('UNO button visibility', () => {
    function setupTable() {
        const store = useGameStore()
        store.players = [
            makePlayer('p-0', 'You', [red5, { ...red5, id: 'c-2' }]),
            { ...makePlayer('p-1', 'Bot', [red5]), isBot: true } satisfies Player,
        ]
        store.gameState = 'PLAYING'
        store.turnState = 'WAITING_FOR_ACTION'
        store.currentPlayerIndex = 0
        // Mutations must go through the store's reactive proxies, not the raw
        // objects, or the computed under test never re-evaluates.
        return { store, human: store.players[0]! }
    }

    it('shows at 2 cards on the human turn and hides again when the hand grows', () => {
        const { store, human } = setupTable()
        expect(store.showUnoButton).toBe(true)

        // Eating a penalty used to leave the latched button visible forever —
        // the bug where a UNO button showed at 3+ cards.
        human.hand.push({ ...red5, id: 'c-3' }, { ...red5, id: 'c-4' })
        expect(store.showUnoButton).toBe(false)
    })

    it('hides after calling UNO', () => {
        const { store } = setupTable()
        expect(store.showUnoButton).toBe(true)
        store.callUno('p-0')
        expect(store.showUnoButton).toBe(false)
    })

    it('shows while the human is exposed in a catch window, even off-turn', () => {
        const { store, human } = setupTable()
        human.hand = [red5]
        store.currentPlayerIndex = 1
        expect(store.showUnoButton).toBe(false)

        store.catchableId = 'p-0'
        expect(store.showUnoButton).toBe(true)

        store.catchableId = null
        expect(store.showUnoButton).toBe(false)
    })

    it('stays hidden when a bot is the one exposed', () => {
        const { store } = setupTable()
        store.currentPlayerIndex = 1
        store.catchableId = 'p-1'
        expect(store.showUnoButton).toBe(false)
    })
})

describe('single-player rule fixes', () => {
    // Issue #182: a drawn Color Roulette opened the drawn-wild colour picker,
    // so it looked like a plain Wild. The victim picks the roulette colour.
    it('plays a drawn Color Roulette without asking the drawer for a colour', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        const roulette: Card = { id: 'c-roul-182', color: 'wild', type: 'wildColorRoulette' }
        const blue1: Card = { id: 'c-blue-1', color: 'blue', type: 'number', value: 1 }
        const bot = makePlayer('p-1', 'Bot', [blue1])
        bot.isBot = true
        store.players = [makePlayer('p-0', 'You', [{ ...blue1, id: 'c-blue-1b' }]), bot]
        store.gameState = 'PLAYING'
        store.currentPlayerIndex = 0
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.drawStack = 0
        store.deck = [roulette]
        store.turnState = 'WAITING_FOR_ACTION'

        store.drawCardsForCurrentPlayer()
        vi.advanceTimersByTime(3000)

        expect(store.pendingDrawnWildCard).toBeNull()
        expect(store.turnState).not.toBe('CHOOSING_DRAWN_WILD_COLOR')
        expect(store.discardPile[store.discardPile.length - 1]?.id).toBe('c-roul-182')
    })

    it('detects a win when wildColorRoulette is played as the last card', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        const roulette: Card = { id: 'c-roul', color: 'wild', type: 'wildColorRoulette' }
        const bot = makePlayer('p-1', 'Bot')
        bot.isBot = true
        store.players = [makePlayer('p-0', 'You', [roulette]), bot]
        store.gameState = 'PLAYING'
        store.currentPlayerIndex = 0
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.turnState = 'WAITING_FOR_ACTION'

        store.playCard('p-0', roulette)

        // Pre-fix, the roulette early-return skipped the win check entirely and
        // the game limped on with a 0-card player.
        expect(store.winnerId).toBe('p-0')
        expect(store.gameState).toBe('GAME_OVER')
    })

    it('rotates hands only among active players, skipping eliminated seats', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        const zero: Card = { id: 'c-zero', color: 'red', type: 'number', value: 0 }
        const cardA: Card = { id: 'c-a', color: 'blue', type: 'number', value: 1 }
        const cardB: Card = { id: 'c-b', color: 'green', type: 'number', value: 2 }
        const cardC: Card = { id: 'c-c', color: 'yellow', type: 'number', value: 3 }
        const elim = makePlayer('p-1', 'Elim', [])
        elim.isEliminated = true
        store.players = [
            makePlayer('p-0', 'You', [zero, cardA]),
            elim,
            makePlayer('p-2', 'Bot', [cardB, cardC]),
        ]
        store.gameState = 'PLAYING'
        store.currentPlayerIndex = 0
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.turnState = 'WAITING_FOR_ACTION'

        store.playCard('p-0', zero)

        // The eliminated seat is never dealt into the rotation (pre-fix it would
        // receive an active hand and strand an active player on 0 cards).
        expect(store.players[1]!.hand).toEqual([])
        // The two active players swapped hands (p-0 held [cardA] after playing 0).
        expect(store.players[0]!.hand.map(c => c.id).sort()).toEqual(['c-b', 'c-c'])
        expect(store.players[2]!.hand.map(c => c.id)).toEqual(['c-a'])
    })

    it('applies the top card effect on an auto (single-match) DiscardAll', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        const discallRed: Card = { id: 'c-da', color: 'red', type: 'discardAll' }
        const redReverse: Card = { id: 'c-rr', color: 'red', type: 'reverse' }
        const blue3: Card = { id: 'c-b3', color: 'blue', type: 'number', value: 3 }
        store.players = [
            makePlayer('p-0', 'You', [discallRed, redReverse, blue3]),
            makePlayer('p-1', 'B1'),
            makePlayer('p-2', 'B2'),
        ]
        store.gameState = 'PLAYING'
        store.currentPlayerIndex = 0
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.direction = 1
        store.turnState = 'WAITING_FOR_ACTION'

        store.playCard('p-0', discallRed)

        // The single matching red card (reverse) became the top and its effect
        // fired — a 3-player reverse flips direction. Pre-fix it was dropped.
        expect(store.direction).toBe(-1)
        // Both red cards were dumped; only the non-matching blue card remains.
        expect(store.players[0]!.hand.map(c => c.id)).toEqual(['c-b3'])
    })

    // Player report 2026-12-22: a bot hit by Color Roulette drew a second card
    // after its first one matched, then played again before the player's turn.
    it('stops a bot victim at the first match and passes the turn once', async () => {
        vi.useFakeTimers()
        const store = useGameStore()
        const green7: Card = { id: 'c-g7', color: 'green', type: 'number', value: 7 }
        const bot = makePlayer('p-1', 'Bot', [green7])
        bot.isBot = true
        store.players = [makePlayer('p-0', 'You', [{ id: 'c-b3', color: 'blue', type: 'number', value: 3 }]), bot]
        store.gameState = 'PLAYING'
        store.discardPile = [{ id: 'c-roul', color: 'wild', type: 'wildColorRoulette' }]
        store.currentColor = 'red'
        store.deck = [
            { id: 'c-g1', color: 'green', type: 'number', value: 1 },
            { id: 'c-g2', color: 'green', type: 'number', value: 2 },
        ]
        store.currentPlayerIndex = 1
        store.turnState = 'CHOOSING_ROULETTE_COLOR'
        await nextTick()

        // The bot's colour pick, as executeBotRouletteChoice makes it.
        store.setRouletteColor('green')
        await nextTick()
        vi.advanceTimersByTime(5000)

        expect(store.players[1]!.hand.map(c => c.id)).toEqual(['c-g7', 'c-g2'])
        expect(store.currentPlayerIndex).toBe(0)
        expect(store.turnState).toBe('WAITING_FOR_ACTION')
    })
})

describe('dealInitialCards generation guard', () => {
    it('stops an abandoned deal loop from mutating the next game', async () => {
        const store = useGameStore()
        store.initializeGame(['You', 'Friend'])

        let dealt = 0
        await store.dealInitialCards(async () => {
            dealt++
            // Rematch fired while the first card's animation was awaiting —
            // the old loop must bail without touching the new game's state.
            if (dealt === 1) store.initializeGame(['You', 'Friend'])
        })

        expect(dealt).toBe(1)
        expect(store.pendingDealCard).toBeNull()
        expect(store.players.every(p => p.hand.length === 0)).toBe(true)
        // The old loop's tail must not flip the new game out of DEALING.
        expect(store.turnState).toBe('DEALING')
        expect(store.isDealing).toBe(true)
    })
})

describe('peak hand', () => {
    it('counts the dealt hand, so a win without drawing is not a peak of 0', async () => {
        const store = useGameStore()
        store.initializeGame(['You', 'Friend'])
        await store.dealInitialCards(async () => {})

        for (const p of store.players) {
            expect(store.playerStats[p.id]!.peakCards).toBeGreaterThanOrEqual(7)
        }
    })

    it('counts the 25th card of a mercy knockout', () => {
        vi.useFakeTimers()
        const store = useGameStore()
        store.initializeGame(['You', 'Friend'])
        const [me, friend] = store.players
        me!.hand = Array.from({ length: 24 }, (_, i) => ({ id: `h-${i}`, color: 'blue', type: 'number', value: 1 }))
        friend!.hand = [red5]
        store.gameState = 'PLAYING'
        store.discardPile = [{ id: 'top', color: 'red', type: 'number', value: 9 }]
        store.currentColor = 'red'
        store.deck = [{ id: 'green-2', color: 'green', type: 'number', value: 2 }]
        store.currentPlayerIndex = 0
        store.turnState = 'WAITING_FOR_ACTION'

        store.drawCardsForCurrentPlayer()
        vi.runAllTimers()

        expect(me!.isEliminated).toBe(true)
        expect(store.playerStats[me!.id]!.peakCards).toBe(25)
    })
})

describe('daily challenge seeding', () => {
    function deckIds(seed?: string): string[] {
        setActivePinia(createPinia())
        const store = useGameStore()
        store.initializeGame(['You', 'Terminator'], 'official', seed ? { dailySeed: seed } : undefined)
        return store.deck.map(c => c.id)
    }

    it('deals the identical deck for the same daily seed', () => {
        expect(deckIds('2026-07-24')).toEqual(deckIds('2026-07-24'))
    })

    it('deals a different deck on a different day', () => {
        expect(deckIds('2026-07-24')).not.toEqual(deckIds('2026-07-25'))
    })

    it('unseeded games stay random', () => {
        expect(deckIds()).not.toEqual(deckIds())
    })

    it('exposes dailyDate during a daily and clears it for a normal game', () => {
        setActivePinia(createPinia())
        const store = useGameStore()
        store.initializeGame(['You', 'Terminator'], 'official', { dailySeed: '2026-08-14' })
        expect(store.dailyDate).toBe('2026-08-14')
        store.initializeGame(['You', 'Terminator'], 'official')
        expect(store.dailyDate).toBeNull()
    })
})

describe('daily turn log', () => {
    const draw2: Card = { id: 'c-d2', color: 'red', type: 'draw2' }

    function seat(hand: Card[]) {
        const store = useGameStore()
        const bot = makePlayer('p-1', 'Terminator')
        bot.isBot = true
        store.players = [makePlayer('p-0', 'You', hand), bot]
        store.gameState = 'PLAYING'
        store.currentPlayerIndex = 0
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.turnState = 'WAITING_FOR_ACTION'
        store.deck = Array.from({ length: 30 }, (_, i) => ({
            id: `deck-${i}`, color: 'blue', type: 'number', value: (i % 9) + 1,
        })) as Card[]
        return store
    }

    it('records a play for the human but not for the bot', () => {
        vi.useFakeTimers()
        const store = seat([red5, draw2])
        store.playCard('p-0', red5)
        store.players[1]!.hand = [{ id: 'b-1', color: 'red', type: 'number', value: 3 }]
        store.playCard('p-1', store.players[1]!.hand[0]!)
        expect(store.turnLog).toEqual(['p'])
    })

    it('distinguishes a plain draw from eating a stack', () => {
        vi.useFakeTimers()
        const store = seat([red5])
        store.drawCardsForCurrentPlayer()
        expect(store.turnLog).toEqual(['d'])

        store.currentPlayerIndex = 0
        store.turnState = 'WAITING_FOR_ACTION'
        store.drawStack = 6
        store.drawCardsForCurrentPlayer()
        expect(store.turnLog).toEqual(['d', 'x'])
    })

    it('starts empty on a new game', () => {
        vi.useFakeTimers()
        const store = seat([red5])
        store.drawCardsForCurrentPlayer()
        expect(store.turnLog.length).toBeGreaterThan(0)
        store.initializeGame(['You', 'Terminator'])
        expect(store.turnLog).toEqual([])
    })
})

describe('bot personalities', () => {
    it('gives each bot seat a profile', () => {
        const store = useGameStore()
        store.initializeGame(['You', 'A', 'B'], 'official', { botIds: ['vera', 'kobra'] })
        const ids = store.players.filter(p => p.isBot).map(p => store.botProfiles[p.id]?.id)
        expect(ids).toEqual(['vera', 'kobra'])
    })

    it('forces the daily opponent no matter what the caller asks for', () => {
        // Everyone in the world must face the same bot on the same deal, so
        // unlock state must not be able to reach into the daily.
        const store = useGameStore()
        store.initializeGame(['You', 'X'], 'official', { dailySeed: '2026-08-09', botIds: ['scrap'] })
        const bot = store.players.find(p => p.isBot)!
        expect(store.botProfiles[bot.id]?.id).toBe('terminator')
    })

    it('falls back to the first rung for an unknown bot id', () => {
        const store = useGameStore()
        store.initializeGame(['You', 'X'], 'official', { botIds: ['does-not-exist'] })
        const bot = store.players.find(p => p.isBot)!
        expect(store.botProfiles[bot.id]?.id).toBe('scrap')
    })

    it('clears profiles from the previous game on rematch', () => {
        const store = useGameStore()
        store.initializeGame(['You', 'A', 'B'], 'official', { botIds: ['vera', 'kobra'] })
        store.initializeGame(['You', 'A'], 'official', { botIds: ['rook'] })
        expect(Object.keys(store.botProfiles)).toHaveLength(1)
    })

    it('softens the dials for a warm-up game but keeps the opponent', () => {
        const store = useGameStore()
        store.initializeGame(['You', 'X'], 'official', { botIds: ['scrap'], warmUp: true })
        const bot = store.players.find(p => p.isBot)!
        const prof = store.botProfiles[bot.id]!
        expect(prof.id).toBe('scrap')
        expect(prof.skill).toBe(0)
        expect(prof.search).toBe(0)
    })

    it('never warms up the daily', () => {
        const store = useGameStore()
        store.initializeGame(['You', 'X'], 'official', { dailySeed: '2026-08-09', warmUp: true })
        const bot = store.players.find(p => p.isBot)!
        expect(store.botProfiles[bot.id]?.skill).toBe(1)
    })
})

/**
 * The daily and the ladder were entirely uninstrumented, so both retention
 * features shipped blind. These pin the events to the real finish path rather
 * than to a hand-built board, so a refactor that moves the watcher cannot
 * quietly stop reporting.
 *
 * The awaits matter: the finish block lives in a Vue watcher, which flushes on
 * the next tick, so asserting straight after playCard sees nothing at all.
 */
describe('daily and ladder analytics', () => {
    const red7: Card = { id: 'c-red-7', color: 'red', type: 'number', value: 7 }

    /** Put the human initializeGame actually created on turn, one card from winning. */
    async function winAsHuman(store: ReturnType<typeof useGameStore>) {
        const human = store.players.find(p => !p.isBot)!
        human.hand = [red7]
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.currentPlayerIndex = store.players.indexOf(human)
        store.gameState = 'PLAYING'
        store.turnState = 'WAITING_FOR_ACTION'
        store.playCard(human.id, red7)
        await nextTick()
        return human
    }

    it('reports a finished daily with its outcome', async () => {
        vi.useFakeTimers()
        const store = useGameStore()
        store.initializeGame(['You', 'Terminator'], 'official', { dailySeed: '2026-08-10' })

        const human = await winAsHuman(store)

        expect(store.winnerId).toBe(human.id)
        expect(track).toHaveBeenCalledWith('daily_finished', expect.objectContaining({ result: 'won' }))
    })

    it('credits no ladder rung for the daily, which pins its own opponent', async () => {
        vi.useFakeTimers()
        const store = useGameStore()
        store.initializeGame(['You', 'Terminator'], 'official', { dailySeed: '2026-08-10' })

        await winAsHuman(store)

        expect(track).not.toHaveBeenCalledWith('bot_defeated', expect.anything())
    })

    it('credits the rung actually beaten in a practice game', async () => {
        vi.useFakeTimers()
        const store = useGameStore()
        store.initializeGame(['You', 'Scrap'], 'official', { botIds: ['scrap'] })

        await winAsHuman(store)

        expect(track).toHaveBeenCalledWith('bot_defeated', { bot_id: 'scrap', rung: 1 })
        expect(track).not.toHaveBeenCalledWith('daily_finished', expect.anything())
    })

    it('tags a warm-up practice game on both ends', async () => {
        vi.useFakeTimers()
        const store = useGameStore()
        store.initializeGame(['You', 'Scrap'], 'official', { botIds: ['scrap'], warmUp: true })

        await winAsHuman(store)

        expect(track).toHaveBeenCalledWith('sp_game_started', expect.objectContaining({ warm_up: true }))
        expect(track).toHaveBeenCalledWith('sp_game_finished', expect.objectContaining({ warm_up: true }))
    })
})

describe('replaying the daily deal for practice', () => {
    const red7: Card = { id: 'c-red-7', color: 'red', type: 'number', value: 7 }

    function deal(opts: { dailySeed?: string; practiceSeed?: string }) {
        setActivePinia(createPinia())
        const store = useGameStore()
        store.initializeGame(['You', 'Terminator'], 'official', opts)
        return store
    }

    it("deals the daily's cards against the daily's opponent, without making it the daily", () => {
        const dailyDeck = deal({ dailySeed: '2026-08-10' }).deck.map(c => c.id)

        const store = deal({ practiceSeed: '2026-08-10' })

        expect(store.deck.map(c => c.id)).toEqual(dailyDeck)
        expect(store.botProfiles['p-1']?.id).toBe('terminator')
        expect(store.dailyDate).toBeNull()
        expect(store.practiceDate).toBe('2026-08-10')
    })

    it('saves no result and credits no ladder rung when it ends', async () => {
        vi.useFakeTimers()
        getSession.mockImplementation(async () => ({ data: { session: { user: { id: 'user-1' } } } }))
        try {
            const store = deal({ practiceSeed: '2026-08-10' })
            const human = store.players.find(p => !p.isBot)!
            human.hand = [red7]
            store.discardPile = [red5]
            store.currentColor = 'red'
            store.currentPlayerIndex = store.players.indexOf(human)
            store.gameState = 'PLAYING'
            store.turnState = 'WAITING_FOR_ACTION'

            store.playCard(human.id, red7)
            await vi.advanceTimersByTimeAsync(0)

            expect(store.winnerId).toBe(human.id)
            expect(rpc).not.toHaveBeenCalled()
            expect(track).not.toHaveBeenCalledWith('bot_defeated', expect.anything())
            expect(track).not.toHaveBeenCalledWith('daily_finished', expect.anything())
        } finally {
            getSession.mockImplementation(async () => ({ data: { session: null } }))
        }
    })
})

describe('daily resume after a reload', () => {
    const today = '2026-08-10'
    const saved = new Map<string, string>()

    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(`${today}T12:00:00`))
        saved.clear()
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => saved.get(k) ?? null,
            setItem: (k: string, v: string) => { saved.set(k, v) },
            removeItem: (k: string) => { saved.delete(k) },
        })
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    async function startDaily() {
        const store = useGameStore()
        store.initializeGame(['You', 'Terminator'], 'official', { dailySeed: today })
        await store.dealInitialCards(async () => {})
        await untilHumanInput(store)
        return store
    }

    async function untilHumanInput(store: ReturnType<typeof useGameStore>) {
        for (let i = 0; i < 400; i++) {
            await nextTick()
            const p = store.currentPlayer
            if (store.gameState !== 'PLAYING') return
            const idle = store.turnState === 'WAITING_FOR_ACTION' ? !store.actionInProgress : store.turnState.startsWith('CHOOSING_')
            if (p && !p.isBot && idle && !store.catchableId) return
            await vi.advanceTimersByTimeAsync(250)
        }
        throw new Error(`the human was never asked to move: ${store.currentPlayer?.name} ${store.turnState} busy=${store.actionInProgress} catchable=${store.catchableId}`)
    }

    /** A page reload: every timer dies, and the store comes back empty. */
    function reload() {
        // clearAllTimers also rewinds the fake clock; a reload keeps the date.
        const now = Date.now()
        vi.clearAllTimers()
        vi.setSystemTime(now)
        setActivePinia(createPinia())
        return useGameStore()
    }

    function table(store: ReturnType<typeof useGameStore>) {
        return {
            hands: store.players.map(p => p.hand.map(c => c.id)),
            deck: store.deck.map(c => c.id),
            top: store.topCard?.id,
            turnState: store.turnState,
            turnLog: [...store.turnLog],
            stats: JSON.parse(JSON.stringify(store.playerStats)),
        }
    }

    it('reopens the same game at the same turn', async () => {
        const before = table(await startDaily())

        const store = reload()

        expect(store.resumeDaily()).toBe(true)
        expect(store.gameState).toBe('PLAYING')
        expect(store.dailyDate).toBe(today)
        expect(table(store)).toEqual(before)
    })

    it('reopens the run with CONTINUE after leaving for the lobby and reloading', async () => {
        const before = table(await startDaily())
        useGameStore().returnToLobby()

        const store = reload()

        expect(store.gameState).toBe('LOBBY')
        expect(store.resumeDaily()).toBe(true)
        expect(table(store)).toEqual(before)
    })

    it('replays a move made just before the reload instead of undoing it', async () => {
        const played = await startDaily()
        played.drawCardsForCurrentPlayer()
        await untilHumanInput(played)
        const after = table(played)

        saved.clear()
        const first = reload()
        first.initializeGame(['You', 'Terminator'], 'official', { dailySeed: today })
        await first.dealInitialCards(async () => {})
        await untilHumanInput(first)
        first.drawCardsForCurrentPlayer()
        const store = reload()

        expect(store.resumeDaily()).toBe(true)
        await untilHumanInput(store)
        expect(table(store)).toEqual(after)
    })

    it('has nothing to resume once the daily is over', async () => {
        const store = await startDaily()
        const human = store.players.find(p => !p.isBot)!
        const red7: Card = { id: 'c-red-7', color: 'red', type: 'number', value: 7 }
        human.hand = [red7]
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.drawStack = 0
        store.currentPlayerIndex = store.players.indexOf(human)
        store.turnState = 'WAITING_FOR_ACTION'
        store.playCard(human.id, red7)
        await nextTick()

        expect(store.gameState).toBe('GAME_OVER')
        expect(reload().resumeDaily()).toBe(false)
    })

    it('keeps a MERCY catch that landed before the reload', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0)
        const store = await startDaily()
        const human = store.players.find(p => !p.isBot)!
        const bot = store.players.find(p => p.isBot)!
        const plus10: Card = { id: 't-plus10', color: 'wild', type: 'draw10' }
        human.hand = [plus10, { id: 't-blue-1', color: 'blue', type: 'number', value: 1 }]
        bot.hand = [1, 2, 3, 4, 5].map(v => ({ id: `t-green-${v}`, color: 'green', type: 'number', value: v }) as Card)
        await nextTick()
        // Down to one card without calling MERCY; the bot pounces at 1.8s,
        // while it is still eating the +10.
        store.playerActionPlayCard(plus10, 'red')
        await vi.advanceTimersByTimeAsync(2000)
        expect(store.playerStats[human.id]!.unoPenalties).toBe(1)
        expect(store.currentPlayer?.isBot).toBe(true)

        const resumed = reload()
        expect(resumed.resumeDaily()).toBe(true)
        await vi.advanceTimersByTimeAsync(10)
        // Knowing the pounce is coming, tap MERCY straight away.
        resumed.callUno(human.id)
        await untilHumanInput(resumed)

        expect(resumed.playerStats[human.id]!.unoPenalties).toBe(1)
    })

    it('sends this tab back to the lobby when another tab saves the daily', async () => {
        let onStorage: ((e: { key: string | null }) => void) | undefined
        vi.stubGlobal('window', {
            addEventListener: (type: string, fn: typeof onStorage) => { if (type === 'storage') onStorage = fn },
        })
        const store = await startDaily()

        onStorage?.({ key: 'some_other_key' })
        expect(store.gameState).toBe('PLAYING')

        onStorage?.({ key: 'uno_daily_game_v1' })
        expect(store.gameState).toBe('LOBBY')
    })

    it('ignores a saved game from yesterday', async () => {
        await startDaily()
        vi.setSystemTime(new Date('2026-08-11T12:00:00'))

        expect(reload().resumeDaily()).toBe(false)
    })
})

describe('saving a finished bot game', () => {
    const red7: Card = { id: 'c-red-7', color: 'red', type: 'number', value: 7 }
    const signedIn = (id: string) => ({ data: { session: { user: { id } } } })

    /** A bot game the human wins with their next card (red7). */
    function oneCardFromWinning() {
        const store = useGameStore()
        const bot = makePlayer('p-1', 'Bot', [red5])
        bot.isBot = true
        store.players = [makePlayer('p-0', 'You', [red7]), bot]
        store.playerStats = Object.fromEntries(['p-0', 'p-1'].map(id => [id, {
            peakCards: 7, drawCardsPlayed: 0, wildCardsPlayed: 0, cardsPlayedTotal: 6, skipsDealt: 0,
            swapsMade: 0, drawsTaken: 0, biggestStackSurvived: 0, unoCalls: 1, unoPenalties: 0,
        }]))
        store.gameState = 'PLAYING'
        store.currentPlayerIndex = 0
        store.discardPile = [red5]
        store.currentColor = 'red'
        store.turnState = 'WAITING_FOR_ACTION'
        return store
    }

    it('saves the win even when the player leaves the victory screen before the session read returns', async () => {
        let release!: () => void
        getSession.mockImplementationOnce(() => new Promise(resolve => {
            release = () => resolve(signedIn('user-1'))
        }))
        const store = oneCardFromWinning()

        store.playCard('p-0', red7)
        await nextTick()
        store.returnToLobby()
        release()
        await vi.waitFor(() => expect(rpc).toHaveBeenCalled())

        expect(rpc).toHaveBeenCalledWith('record_bot_result', expect.objectContaining({ p_result: 'won', p_cards_played_total: 7 }))
    })

    it('retries the save while the server is down, and stops once it lands', async () => {
        vi.useFakeTimers()
        getSession.mockResolvedValueOnce(signedIn('user-1')).mockResolvedValueOnce(signedIn('user-1'))
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'Service Unavailable' } } as never)
        const store = oneCardFromWinning()

        store.playCard('p-0', red7)
        await vi.advanceTimersByTimeAsync(0)
        expect(rpc).toHaveBeenCalledTimes(1)

        await vi.advanceTimersByTimeAsync(5_000)
        expect(rpc).toHaveBeenCalledTimes(2)
        const gameIds = (rpc.mock.calls as unknown as [string, { p_game_id: string }][]).map(call => call[1].p_game_id)
        expect(gameIds[1]).toBe(gameIds[0])

        await vi.advanceTimersByTimeAsync(600_000)
        expect(rpc).toHaveBeenCalledTimes(2)
    })

    it('waits out a session read that fails while the auth server is down, instead of dropping the game', async () => {
        vi.useFakeTimers()
        getSession
            .mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } } as never)
            .mockResolvedValueOnce(signedIn('user-1'))
        const store = oneCardFromWinning()

        store.playCard('p-0', red7)
        await vi.advanceTimersByTimeAsync(0)
        expect(rpc).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(5_000)
        expect(rpc).toHaveBeenCalledOnce()
    })

    it('stops retrying once a different account is signed in', async () => {
        vi.useFakeTimers()
        getSession.mockResolvedValueOnce(signedIn('user-1')).mockResolvedValueOnce(signedIn('user-2'))
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'Service Unavailable' } } as never)
        const store = oneCardFromWinning()

        store.playCard('p-0', red7)
        await vi.advanceTimersByTimeAsync(600_000)
        expect(rpc).toHaveBeenCalledTimes(1)
    })
})
