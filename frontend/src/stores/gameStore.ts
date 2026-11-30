import { defineStore } from 'pinia'
import { ref, computed, watch, toRaw } from 'vue'
import type { Card, Player, GameState, TurnState, CardColor } from '../types/card'
import * as engine from '@engine'
import type { EngineEvent, EngineState } from '@engine'
import { canPlayCard, getDrawValue, generateFullDeck, shuffleDeck } from '@engine'
import {
    BOT_LADDER, botById, dailyBot, warmUp, chooseSwapTarget, chooseWildColor, chooseDiscardAllTop,
    chooseRouletteColor, wantsSwap, willCatchMercy,
    type BotProfile,
} from '@engine/bot'
import { chooseBotCard } from '@engine/botSearch'
import { seededRng } from '../utils/seededRng'
import { markDailyDone, loadDailyProgress, saveDailyProgress, clearDailyProgress, DAILY_PROGRESS_KEY } from '../utils/dailyChallenge'
import { recordBotWin } from '../utils/botLadder'
import type { StackingMode } from '@engine'
import { soundEffects } from '../composables/useSoundEffects'
import { supabase } from '../lib/supabase'
import { track } from '../utils/analytics'

// Waits between retries of a bot-game result save: about 5 minutes in all,
// enough to ride out a database restart while the tab stays open.
const RESULT_RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 60_000, 60_000, 60_000]

export const useGameStore = defineStore('game', () => {
    // Timings (single tunable block).
    //
    // Two distinct categories — don't blindly cut both:
    //   BOT_DELAYS         pure dead time waiting on the bot. Cut aggressively.
    //   COMPREHENSION_STALLS  time the human needs to absorb what just happened
    //                      (stack landing, roulette spin, mercy elimination).
    //                      These ARE the drama — over-cutting makes the game feel
    //                      anaemic even when "snappier" by the stopwatch.
    const TIMINGS = {
        // --- BOT_DELAYS (pure dead time) ---
        botThink: 1100,                 // turn-start -> bot acts (was 2000)
        botRoulette: 250,               // bot reacts to roulette (was 500)
        botRouletteColorPick: 600,      // bot picks roulette target color (was 1500)

        // --- COMPREHENSION_STALLS (human reads the moment) ---
        drawStaggerPenalty: 200,        // per card when human eats a +N stack (was 250 -> 90 too fast, restored drama)
        drawUntilPlayableRetry: 280,    // between unplayable draws so human reads each card (was 400 -> 150 too fast)
        drawnPlayableAutoPlay: 750,     // pause to read the drawn card before it auto-plays (was 1000 -> 400 too fast)
        rouletteSpin: 520,              // between roulette card reveals — the most dramatic beat (was 800 -> 320 too fast)
        rouletteSafeStall: 1100,        // "Safe!" pause — relief should breathe (was 1500 -> 600 too fast)
        rouletteEliminatedStall: 1500,  // mercy-elimination during roulette — emotional landing (was 1000 -> 400 way too fast)
    } as const

    // --- State ---
    const gameState = ref<GameState>('LOBBY')
    const turnState = ref<TurnState>('WAITING_FOR_ACTION')

    // Dealing Animation State
    const isDealing = ref(false)
    const pendingDealCard = ref<{ playerId: string; card: Card } | null>(null)

    const deck = ref<Card[]>([])
    const discardPile = ref<Card[]>([])

    const players = ref<Player[]>([])
    const currentPlayerIndex = ref(0)
    const direction = ref<1 | -1>(1)

    const drawStack = ref(0)
    // One character per human turn: played / drew / ate a stack. Drives the
    // daily's share grid, and is the substrate a replay would need later.
    const turnLog = ref<string[]>([])
    const currentColor = ref<CardColor>('red')

    // For Roulette logic
    const rouletteTargetColor = ref<CardColor | null>(null)

    // For draw-until-playable wild card color selection
    const pendingDrawnWildCard = ref<Card | null>(null)

    // For Discard All top card selection
    const pendingDiscardAllCards = ref<Card[]>([])

    const winnerId = ref<string | null>(null)
    const swapInitiatorId = ref<string | null>(null)
    const hasCalledUno = ref<Record<string, boolean>>({})
    // A player who hit 1 card without calling UNO — catchable until the window
    // closes. If it's a bot, the human gets a CAUGHT button; if it's the human,
    // a bot may catch them (~70%). Penalty is a brutal draw 10 (No Mercy).
    const catchableId = ref<string | null>(null)
    let catchTimer: ReturnType<typeof setTimeout> | null = null
    const UNO_PENALTY = 10

    // Re-entrancy guard. Set when a play/draw is in flight so rapid clicks don't queue
    // up actions while bot delays / draw cascades / animations are still resolving.
    const actionInProgress = ref(false)

    // When the human throws their own card, PlayerHand already shows a flying-clone
    // animation arriving on the discard pile. CardPile would otherwise also fire its
    // "slam from above" on the new top card — double animation. Set this true right
    // before player-initiated playCard; CardPile reads + resets it. Bot plays leave
    // it false, so the slam is the ONLY visual (which is correct — there's no clone
    // for bot throws).
    const suppressDiscardSlam = ref(false)

    // Provenance of the most recent play — who threw which card. Drives the
    // seat-to-pile throw animation and special-card payoffs in GameView. The
    // counter retriggers watchers even when consecutive plays look identical.
    const lastPlay = ref<{ playerId: string; card: Card; n: number } | null>(null)
    let playCounter = 0

    // Stacking mode - persists in localStorage so the user keeps their pick across sessions
    function loadStackingMode(): StackingMode {
        try {
            const v = localStorage.getItem('uno_stacking_mode')
            if (v === 'official' || v === 'house' || v === 'casual') return v
        } catch { /* localStorage unavailable */ }
        // House until a player picks: the lobby's default for rooms and public tables.
        // The engine's own default stays Official, since the server leans on it.
        return 'house'
    }
    const stackingMode = ref<StackingMode>(loadStackingMode())
    /** The player's own pick, as saved. The lobby's picker reads this, never the
     *  last game's rules: the daily always plays Official and must not change it. */
    const preferredStackingMode = ref<StackingMode>(stackingMode.value)
    function setStackingMode(m: StackingMode) {
        stackingMode.value = m
        preferredStackingMode.value = m
        try { localStorage.setItem('uno_stacking_mode', m) } catch { /* noop */ }
    }

    // --- Per-player stat tracking (keyed by player id) ---
    const gameStartTime = ref<number>(0)
    const playerStats = ref<Record<string, {
        peakCards: number
        drawCardsPlayed: number
        wildCardsPlayed: number
        cardsPlayedTotal: number
        skipsDealt: number
        swapsMade: number
        drawsTaken: number
        biggestStackSurvived: number
        unoCalls: number
        unoPenalties: number
    }>>({})

    // --- Getters ---
    const currentPlayer = computed(() => players.value[currentPlayerIndex.value])
    const topCard = computed(() => discardPile.value[discardPile.value.length - 1])

    // Derived, never latched — a stored flag here once stuck visible after the
    // hand grew past 2 (draw penalties), showing a pointless UNO button at 3+
    // cards. Show it only while calling UNO is meaningful: the human's turn at
    // exactly 2 cards (including choosing a drawn wild's color, since that
    // play counts as going to 1), or while exposed in a catch window.
    const showUnoButton = computed(() => {
        if (gameState.value !== 'PLAYING') return false
        const human = players.value.find(pl => !pl.isBot)
        if (!human || human.isEliminated || hasCalledUno.value[human.id]) return false
        if (catchableId.value === human.id) return true
        return currentPlayer.value?.id === human.id
            && (turnState.value === 'WAITING_FOR_ACTION' || turnState.value === 'CHOOSING_DRAWN_WILD_COLOR')
            && human.hand.length === 2
    })

    // --- Engine bridge ---

    // The engine works on plain mutable state; here that state lives in the
    // store's refs, bridged through accessors so engine mutations hit the same
    // reactive objects the components render.
    const engineState: EngineState = {
        get players() { return players.value }, set players(v) { players.value = v },
        get deck() { return deck.value }, set deck(v) { deck.value = v },
        get discardPile() { return discardPile.value }, set discardPile(v) { discardPile.value = v },
        get currentPlayerIndex() { return currentPlayerIndex.value }, set currentPlayerIndex(v) { currentPlayerIndex.value = v },
        get direction() { return direction.value }, set direction(v) { direction.value = v },
        get drawStack() { return drawStack.value }, set drawStack(v) { drawStack.value = v },
        get currentColor() { return currentColor.value }, set currentColor(v) { currentColor.value = v },
        get turnState() { return turnState.value }, set turnState(v) { turnState.value = v },
        get gameState() { return gameState.value }, set gameState(v) { gameState.value = v },
        get winnerId() { return winnerId.value }, set winnerId(v) { winnerId.value = v },
        get rouletteTargetColor() { return rouletteTargetColor.value }, set rouletteTargetColor(v) { rouletteTargetColor.value = v },
        get pendingDiscardAllCards() { return pendingDiscardAllCards.value }, set pendingDiscardAllCards(v) { pendingDiscardAllCards.value = v },
        get swapInitiatorId() { return swapInitiatorId.value }, set swapInitiatorId(v) { swapInitiatorId.value = v },
        get hasCalledUno() { return hasCalledUno.value }, set hasCalledUno(v) { hasCalledUno.value = v },
        get stackingMode() { return stackingMode.value }, set stackingMode(v) { stackingMode.value = v },
    }

    function rawEngineState(): EngineState {
        return {
            players: toRaw(players.value), deck: toRaw(deck.value), discardPile: toRaw(discardPile.value),
            currentPlayerIndex: currentPlayerIndex.value, direction: direction.value, drawStack: drawStack.value,
            currentColor: currentColor.value, turnState: turnState.value, gameState: gameState.value,
            winnerId: winnerId.value, rouletteTargetColor: rouletteTargetColor.value,
            pendingDiscardAllCards: toRaw(pendingDiscardAllCards.value), swapInitiatorId: swapInitiatorId.value,
            hasCalledUno: { ...hasCalledUno.value }, stackingMode: stackingMode.value,
        }
    }

    // Map engine events onto host concerns: sounds, stats, the action guard,
    // and UNO policy (bot auto-call odds / catch windows are host decisions).
    function applyEvents(events: EngineEvent[]) {
        for (const e of events) {
            switch (e.t) {
                case 'RESHUFFLE':
                    soundEffects.playCardShuffle()
                    break
                case 'DRAW':
                    soundEffects.playCardPick()
                    break
                case 'TURN_ADVANCED':
                case 'PLAY_AGAIN':
                    // The previous player's action has fully resolved (or Skip
                    // Everyone kept the turn) — release the action guard.
                    actionInProgress.value = false
                    break
                case 'UNO_PENALTY': {
                    const s = playerStats.value[e.playerId]
                    if (s) s.unoPenalties++
                    break
                }
                case 'AT_ONE_UNCALLED': {
                    const p = players.value.find(x => x.id === e.playerId)
                    if (!p) break
                    if (p.isBot && willCatchMercy(profileFor(p), hostRng)) {
                        callUno(p.id)
                    } else {
                        openCatchWindow(p)
                    }
                    break
                }
                case 'ELIMINATED': {
                    // The hand is already empty, so the loop below cannot see the 25.
                    const s = playerStats.value[e.playerId]
                    if (s && e.handSize > s.peakCards) s.peakCards = e.handSize
                    break
                }
                case 'GAME_OVER':
                case 'CHOOSE_DISCARD_ALL_TOP':
                    // State carries these; the gameState watcher handles logging.
                    break
            }
        }
        // Hands also grow without a DRAW (the deal, a 7 swap, a 0 pass), so
        // read every hand after each batch, the way multiplayer reads snapshots.
        for (const p of players.value) {
            const s = playerStats.value[p.id]
            if (s && p.hand.length > s.peakCards) s.peakCards = p.hand.length
        }
    }

    // --- Actions ---

    // Bumped whenever the current deal becomes obsolete (new game, return to
    // lobby). The async deal loop checks it after every await so a deal that
    // outlives its game can't keep mutating the next game's state.
    let dealGeneration = 0
    let spStartedAt = 0
    let warmGame = false

    // The host's randomness source. The daily challenge swaps in a
    // date-seeded PRNG so shuffle, deals, and bot decisions replay
    // identically for every player in the world on the same day.
    let hostRng: () => number = Math.random
    // Draws taken from the daily's seeded sequence. Saved with the game, so a
    // resumed daily carries on from the same point in the sequence.
    let rngCalls = 0
    function dailyRng(date: string, skip = 0): () => number {
        const next = seededRng(`uno-daily-${date}`)
        for (let i = 0; i < skip; i++) next()
        rngCalls = skip
        return () => { rngCalls++; return next() }
    }
    // Ref, not a local: views need to know the game on screen is the daily
    // (the game-over nudge must not offer today's deal after the daily itself).
    const dailyDate = ref<string | null>(null)
    // A replay of that day's deal after the daily itself: the same cards and
    // the same opponent, but it saves nothing, because the player has seen the deal.
    const practiceDate = ref<string | null>(null)
    /** Personality per bot seat, keyed by player id. */
    const botProfiles = ref<Record<string, BotProfile>>({})
    function profileFor(p: Player): BotProfile {
        return botProfiles.value[p.id] ?? BOT_LADDER[0]!
    }

    function initializeGame(
        playerNames: string[],
        mode?: StackingMode,
        opts?: { dailySeed?: string; practiceSeed?: string; botIds?: string[]; warmUp?: boolean },
    ) {
        dailyDate.value = opts?.dailySeed ?? null
        practiceDate.value = dailyDate.value ? null : opts?.practiceSeed ?? null
        const seed = dailyDate.value ?? practiceDate.value
        hostRng = seed ? dailyRng(seed) : Math.random
        dealGeneration++
        closeCatchWindow()
        if (mode && seed) stackingMode.value = mode
        else if (mode) setStackingMode(mode)
        spStartedAt = Date.now()
        warmGame = !seed && opts?.warmUp === true
        track('sp_game_started', { rules: stackingMode.value, warm_up: warmGame })
        players.value = playerNames.map((name, index) => ({
            id: `p-${index}`,
            name,
            hand: [],
            isEliminated: false,
            isBot: index > 0,
            score: 0
        }))
        // The daily forces its opponent rather than accepting one, so no
        // caller — and no unlock state — can change who the world plays.
        const seat = (i: number): BotProfile => {
            if (seed) return dailyBot()
            const prof = botById(opts?.botIds?.[i] ?? BOT_LADDER[0]!.id)
            return warmGame ? warmUp(prof) : prof
        }
        botProfiles.value = Object.fromEntries(
            players.value.filter(p => p.isBot).map((p, i) => [p.id, seat(i)]),
        )

        const rawDeck = generateFullDeck()
        deck.value = shuffleDeck(rawDeck, hostRng)
        discardPile.value = []

        // DON'T deal cards here - will be done incrementally via dealInitialCards()

        currentPlayerIndex.value = 0
        direction.value = 1
        drawStack.value = 0
        turnLog.value = []
        gameState.value = 'PLAYING'
        winnerId.value = null
        turnState.value = 'DEALING'
        rouletteTargetColor.value = null
        isDealing.value = true
        hasCalledUno.value = {}
        // GameView persists across rematches, so any in-flight flags from the
        // previous game must be cleared here or they leak into the new one.
        actionInProgress.value = false
        suppressDiscardSlam.value = false
        pendingDealCard.value = null
        pendingDrawnWildCard.value = null
        pendingDiscardAllCards.value = []
        swapInitiatorId.value = null
        gameStartTime.value = Date.now()

        // Initialize per-player stats
        const stats: typeof playerStats.value = {}
        for (const p of players.value) {
            stats[p.id] = {
                peakCards: 0, drawCardsPlayed: 0, wildCardsPlayed: 0,
                cardsPlayedTotal: 0, skipsDealt: 0, swapsMade: 0,
                drawsTaken: 0, biggestStackSurvived: 0, unoCalls: 0, unoPenalties: 0
            }
        }
        playerStats.value = stats
    }

    // Async function to deal initial cards one-by-one with animation support
    async function dealInitialCards(onCardDealt: (playerId: string, card: Card) => Promise<void>) {
        const CARDS_PER_PLAYER = 7
        const myGen = dealGeneration

        for (let round = 0; round < CARDS_PER_PLAYER; round++) {
            for (const player of players.value) {
                const card = drawCardFromDeck()
                if (!card) continue

                // Set pending card for animation
                pendingDealCard.value = { playerId: player.id, card }

                // Wait for animation callback. Animations are best-effort eye
                // candy — if one throws, the card is dealt instantly rather
                // than aborting the loop and stranding the game in DEALING.
                try {
                    await onCardDealt(player.id, card)
                } catch { /* animation failed — deal without it */ }

                // Deal became obsolete while awaiting (player left mid-deal,
                // rematch re-initialized) — stop before touching fresh state.
                // Clear the pending card so the stale entry can't render into
                // whatever view replaces this game.
                if (myGen !== dealGeneration) {
                    pendingDealCard.value = null
                    return
                }

                // Add card to hand after animation
                player.hand.push(card)
                pendingDealCard.value = null
            }
        }

        if (myGen !== dealGeneration) return

        // Deal the first discard and apply its effect per UNO rules
        const ev: EngineEvent[] = []
        engine.drawFirstDiscard(engineState, ev, hostRng)
        applyEvents(ev)

        // Dealing complete
        isDealing.value = false
        turnState.value = 'WAITING_FOR_ACTION'

    }

    function drawCardFromDeck(): Card | undefined {
        const ev: EngineEvent[] = []
        const card = engine.drawCardFromDeck(engineState, ev, hostRng)
        applyEvents(ev)
        return card
    }

    function drawCardToHand(player: Player): Card | undefined {
        const ev: EngineEvent[] = []
        const card = engine.drawCardToHand(engineState, player.id, ev, hostRng)
        applyEvents(ev)
        return card
    }

    function advanceTurn() {
        const ev: EngineEvent[] = []
        engine.advanceTurn(engineState, ev)
        applyEvents(ev)
    }

    function callUno(playerId: string) {
        hasCalledUno.value[playerId] = true
        // Calling UNO closes our own catch window — we're safe.
        if (catchableId.value === playerId) closeCatchWindow()
        const s = playerStats.value[playerId]
        if (s) s.unoCalls++
    }

    function clearCatchTimer() {
        if (catchTimer) { clearTimeout(catchTimer); catchTimer = null }
    }

    function closeCatchWindow() {
        catchableId.value = null
        clearCatchTimer()
    }

    // A player ended an action on exactly 1 card without calling UNO — open the
    // catch window. Bots forget ~30% of the time (existing), so this fires for
    // the human's exposure and for a bot that didn't auto-call.
    function openCatchWindow(player: Player) {
        armCatchWindow(player, !player.isBot && hostRng() < 0.7)
    }

    // Split from openCatchWindow so a resumed daily can re-arm a window with
    // the pounce it already rolled, instead of rolling again.
    let catchWillFire = false
    // Set while a resumed daily replays a move during which the bot's catch
    // had already landed: the pounce comes at once, not after a fresh window
    // the player could now beat by tapping MERCY.
    let replayCaught = false
    function armCatchWindow(player: Player, willCatch: boolean) {
        closeCatchWindow()
        catchableId.value = player.id
        catchWillFire = willCatch
        if (player.isBot) {
            // Bot forgot UNO — the human can catch it. Window auto-closes if missed.
            catchTimer = setTimeout(() => {
                if (catchableId.value === player.id) closeCatchWindow()
            }, 7000)
        } else {
            // Human is exposed — the UNO button derives from catchableId, and
            // a bot may pounce ~70% of the time before the window closes.
            const delay = replayCaught && willCatch ? 0 : 1800 + Math.random() * 1600
            if (willCatch) replayCaught = false
            catchTimer = setTimeout(() => {
                if (catchableId.value !== player.id) return
                if (willCatch) {
                    penalizeForgottenUno(player.id)
                    noteDailyCatch()
                } else closeCatchWindow()
            }, delay)
        }
    }

    function penalizeForgottenUno(playerId: string) {
        const p = players.value.find(x => x.id === playerId)
        if (!p) { closeCatchWindow(); return }
        closeCatchWindow()
        const s = playerStats.value[p.id]
        if (s) s.unoPenalties++
        // Draw the penalty (mercy elimination is handled inside the engine).
        const ev: EngineEvent[] = []
        engine.penalizeUnoDraws(engineState, p.id, UNO_PENALTY, ev, hostRng)
        applyEvents(ev)
    }

    // Human catches an opponent (bot) who forgot UNO.
    function catchNoUno(targetId: string) {
        if (catchableId.value !== targetId) return
        penalizeForgottenUno(targetId)
    }

    function playCard(playerId: string, card: Card, selectedColor?: CardColor) {
        const player = players.value.find(p => p.id === playerId)
        if (!player) return

        // Host policy: a bot facing a multi-match Discard All picks its top
        // card by profile; a human gets the picker (engine enters that state).
        let discardAllTopPickId: string | undefined
        if (card.type === 'discardAll' && player.isBot) {
            const matches = player.hand.filter(c => c.color === card.color && c.id !== card.id)
            if (matches.length > 1) {
                discardAllTopPickId = chooseDiscardAllTop(matches, profileFor(player), hostRng).id
            }
        }

        const res = engine.playCard(engineState, playerId, card.id, { selectedColor, discardAllTopPickId, rng: hostRng })
        if (!res.ok) return

        if (!player.isBot) turnLog.value.push('p')

        // Apply events before setting lastPlay: its watcher is flush:'sync'
        // (GameView throw animation), so an exception there would unwind this
        // function — the action guard and UNO policy must already be settled.
        applyEvents(res.events)

        // Track card play stats
        const s = playerStats.value[playerId]
        if (s) {
            s.cardsPlayedTotal++
            if (card.color === 'wild') s.wildCardsPlayed++
            if (getDrawValue(card) > 0) s.drawCardsPlayed++
            if (card.type === 'skip' || card.type === 'skipEveryone') s.skipsDealt++
        }

        playCounter++
        lastPlay.value = { playerId, card, n: playCounter }

        // Sounds
        soundEffects.playCardLand()
        if (card.color === 'wild' || card.type.includes('draw') || card.type === 'skip' || card.type === 'reverse') {
            soundEffects.playSpecialCard()
        }
    }

    function applyCardEffect(card: Card) {
        const ev: EngineEvent[] = []
        engine.applyCardEffect(engineState, card, ev)
        applyEvents(ev)
    }

    function rotateHands() {
        engine.rotateActiveHands(engineState)
    }

    function drawCardsForCurrentPlayer() {
        const p = currentPlayer.value
        if (!p) return
        actionInProgress.value = true

        if (!p.isBot) turnLog.value.push(drawStack.value > 0 ? 'x' : 'd')

        if (drawStack.value > 0) {
            // Stacking Penalty Draw
            const cardsToDraw = drawStack.value
            const ps = playerStats.value[p.id]
            if (ps) {
                ps.drawsTaken++
                if (cardsToDraw > ps.biggestStackSurvived) {
                    ps.biggestStackSurvived = cardsToDraw
                }
            }
            drawStack.value = 0
            let drawnCount = 0
            function drawNext() {
                // If this player got eliminated mid-stack (crossed the mercy
                // threshold) or the game ended, stop shoveling cards into an
                // emptied hand and don't advance a finished game.
                if (p?.isEliminated || gameState.value === 'GAME_OVER') {
                    if (gameState.value !== 'GAME_OVER') advanceTurn()
                    return
                }
                if (drawnCount < cardsToDraw) {
                    if (p) drawCardToHand(p)
                    drawnCount++
                    setTimeout(drawNext, TIMINGS.drawStaggerPenalty)
                } else {
                    advanceTurn()
                }
            }
            drawNext()
        } else {
            // Standard Draw: Draw Until Playable
            // Creating a loop with delay for visual effect

            function drawUntilPlayable() {
                // Dead-end bails must release the turn — otherwise actionInProgress
                // stays true with no advanceTurn and the whole game soft-locks
                // (e.g. deck + discard both run dry mid-draw).
                if (!p || !topCard.value) { advanceTurn(); return }
                const ps = playerStats.value[p.id]
                if (ps) ps.drawsTaken++
                // Draw 1
                const card = drawCardToHand(p)
                if (!card) { advanceTurn(); return }
                // The draw that reaches 25 eliminates before any play: the drawn
                // card is already in the discard pile, so it cannot be played.
                if (p.isEliminated) {
                    if (gameState.value !== 'GAME_OVER') advanceTurn()
                    return
                }

                // Check if playable
                if (canPlayCard(card, topCard.value, currentColor.value, 0, stackingMode.value)) {
                    // Playable! Rule: "then immediately play it"
                    setTimeout(() => {
                        // Color Roulette's colour is the victim's call, so it plays straight through.
                        if (card.color === 'wild' && card.type !== 'wildColorRoulette' && !p.isBot) {
                            // Human player needs to pick a color - show modal
                            pendingDrawnWildCard.value = card
                            turnState.value = 'CHOOSING_DRAWN_WILD_COLOR'
                            return
                        }
                        let colorToPick: CardColor | undefined
                        if (card.color === 'wild') {
                            colorToPick = chooseBotColor(p)
                        }
                        playerActionPlayCard(card, colorToPick)
                    }, TIMINGS.drawnPlayableAutoPlay)
                    return
                } else {
                    // Draw again
                    setTimeout(drawUntilPlayable, TIMINGS.drawUntilPlayableRetry)
                }
            }
            drawUntilPlayable()
        }
    }

    // Execute Roulette Draw Logic — the engine does one draw per step, the
    // store owns the pacing stalls between steps.
    function executeRouletteDraw() {
        const ev: EngineEvent[] = []
        const outcome = engine.rouletteDrawStep(engineState, ev, hostRng)
        applyEvents(ev)

        if (outcome === 'match') {
            // Add a stall so the user can see the final card before turn jumps
            setTimeout(finishRouletteTurn, TIMINGS.rouletteSafeStall)
        } else if (outcome === 'eliminated') {
            // Mercy rule trigger — emotional landing needs to breathe.
            setTimeout(finishRouletteTurn, TIMINGS.rouletteEliminatedStall)
        } else if (outcome === 'continue') {
            setTimeout(executeRouletteDraw, TIMINGS.rouletteSpin)
        }
        // 'exhausted': the engine already ended the turn — nothing to schedule.
    }

    function finishRouletteTurn() {
        const ev: EngineEvent[] = []
        engine.finishRouletteTurn(engineState, ev)
        applyEvents(ev)
    }

    function executeBotRouletteChoice() {
        if (!currentPlayer.value?.isBot || turnState.value !== 'CHOOSING_ROULETTE_COLOR') return

        const bot = currentPlayer.value
        const color = chooseRouletteColor(bot.hand, profileFor(bot), hostRng, discardPile.value)

        // Small delay for realism
        setTimeout(() => {
            if (turnState.value === 'CHOOSING_ROULETTE_COLOR') {
                setRouletteColor(color)
            }
        }, TIMINGS.botRouletteColorPick)
    }

    function swapHands(targetPlayerId: string) {
        if (turnState.value !== 'CHOOSING_PLAYER_TO_SWAP') return
        const initiatorId = swapInitiatorId.value
        const ev: EngineEvent[] = []
        const swapped = engine.swapHands(engineState, targetPlayerId, ev)
        if (swapped && initiatorId) {
            const s = playerStats.value[initiatorId]
            if (s) s.swapsMade++
        }
        applyEvents(ev)
    }

    function skipSwap() {
        if (turnState.value !== 'CHOOSING_PLAYER_TO_SWAP') return
        const ev: EngineEvent[] = []
        engine.skipSwap(engineState, ev)
        applyEvents(ev)
    }

    function returnToLobby() {
        dealGeneration++
        closeCatchWindow()
        gameState.value = 'LOBBY'
        players.value = []
        deck.value = []
        discardPile.value = []
    }

    function playerActionPlayCard(card: Card, selectedColor?: CardColor) {
        if (!currentPlayer.value) return
        actionInProgress.value = true
        playCard(currentPlayer.value.id, card, selectedColor)
    }

    // --- Bot AI Logic ---

    function executeBotTurn() {
        const bot = currentPlayer.value
        if (!bot || !bot.isBot || gameState.value !== 'PLAYING') return

        // Handle special states for Bot
        if (turnState.value === 'ROULETTE_DRAWING') {
            executeRouletteDraw()
            return
        }

        if (turnState.value !== 'WAITING_FOR_ACTION') return

        if (!topCard.value) return
        const opponent = players.value.find(p => p.id !== bot.id && !p.isEliminated)
        if (!opponent) return

        // Raw state: the bot's lookahead clones and replays it many times, and
        // reactive proxies would make every read of that work tracked and slow.
        const raw = rawEngineState()
        const move = chooseBotCard(
            raw,
            raw.players.find(p => p.id === bot.id)!,
            raw.players.find(p => p.id === opponent.id)!,
            profileFor(bot),
            hostRng,
        )
        if (move) {
            const colorToPick = move.card.color === 'wild' ? (move.color ?? chooseBotColor(bot)) : undefined
            playerActionPlayCard(move.card, colorToPick)
        } else {
            drawCardsForCurrentPlayer()
        }
    }

    function chooseBotColor(bot: Player): CardColor {
        return chooseWildColor(bot.hand, profileFor(bot), hostRng)
    }

    function executeBotSwap() {
        if (!currentPlayer.value?.isBot || turnState.value !== 'CHOOSING_PLAYER_TO_SWAP') return
        const bot = currentPlayer.value
        const otherPlayers = players.value.filter(p => p.id !== bot?.id && !p.isEliminated)
        const target = bot && chooseSwapTarget(
            { playable: [], drawStack: 0, opponents: otherPlayers },
            profileFor(bot),
            hostRng,
        )
        if (target && wantsSwap(bot, target, profileFor(bot), hostRng)) swapHands(target.id)
        else skipSwap()
    }

    watch([currentPlayerIndex, gameState, turnState, topCard], () => {
        if (gameState.value !== 'PLAYING') return

        const player = currentPlayer.value
        // If it's a bot's turn OR bot is forced to act (Roulette)
        if (player?.isBot) {
            // Debounce slightly to prevent rapid-fire on same turn
            setTimeout(() => {
                // Re-check conditions after delay (game might have ended or state changed)
                if (gameState.value !== 'PLAYING') return
                if (currentPlayerIndex.value !== players.value.indexOf(player) &&
                    turnState.value !== 'ROULETTE_DRAWING' &&
                    turnState.value !== 'CHOOSING_ROULETTE_COLOR' &&
                    turnState.value !== 'CHOOSING_DISCARD_ALL_TOP') return

                if (turnState.value === 'CHOOSING_DISCARD_ALL_TOP') {
                    const cards = pendingDiscardAllCards.value
                    if (cards.length > 0) {
                        selectDiscardAllTop(chooseDiscardAllTop(cards, profileFor(player), hostRng).id)
                    }
                } else if (turnState.value === 'CHOOSING_PLAYER_TO_SWAP') {
                    executeBotSwap()
                } else if (turnState.value === 'ROULETTE_DRAWING') {
                    executeRouletteDraw()
                } else if (turnState.value === 'CHOOSING_ROULETTE_COLOR') {
                    executeBotRouletteChoice()
                } else {
                    executeBotTurn()
                }
            }, turnState.value === 'ROULETTE_DRAWING' ? TIMINGS.botRoulette : TIMINGS.botThink)
        } else {
            // Human player logic:
            // The drawing loop is started by setRouletteColor once they choose.
            // No automated action needed here for WAITING_FOR_ACTION.
        }
    }, { immediate: true })

    // Auto-log results when game ends
    watch(gameState, (newState) => {
        if (newState === 'GAME_OVER') {
            const human = players.value.find(p => !p.isBot)
            track('sp_game_finished', {
                result: human && winnerId.value === human.id ? 'won' : 'lost',
                duration_seconds: spStartedAt ? Math.round((Date.now() - spStartedAt) / 1000) : undefined,
                rules: stackingMode.value,
                warm_up: warmGame,
            })
            if (practiceDate.value) return
            // Ladder progress is solo-only and never from the daily: the daily
            // pins its own opponent, so clearing it would otherwise unlock the
            // hardest rung without ever facing the ones below it.
            if (!dailyDate.value && human && winnerId.value === human.id) {
                const beaten = players.value.find(pl => pl.isBot)
                if (beaten) {
                    const prof = botProfiles.value[beaten.id]
                    if (prof) {
                        recordBotWin(prof.id)
                        // Rung, not just id: the drop-off per rung is what says
                        // whether the ladder pulls people back or stalls them.
                        track('bot_defeated', {
                            bot_id: prof.id,
                            rung: BOT_LADDER.findIndex(b => b.id === prof.id) + 1,
                        })
                    }
                }
            }
            if (dailyDate.value) {
                const humanStats = human ? playerStats.value[human.id] : null
                const dailyResult = human && winnerId.value === human.id
                    ? 'won'
                    : (human?.isEliminated ? 'eliminated' : 'lost')
                const dailyTurns = humanStats ? humanStats.cardsPlayedTotal + humanStats.drawsTaken : 0
                markDailyDone({
                    date: dailyDate.value,
                    result: dailyResult,
                    turns: dailyTurns,
                    log: turnLog.value.join(''),
                })
                clearDailyProgress()
                // Separate from sp_game_finished, which cannot distinguish the
                // daily from a practice game, and cannot see 'eliminated' at all.
                track('daily_finished', { result: dailyResult, turns: dailyTurns })
            }
            logGameResults()
        }
    })

    async function logGameResults() {
        // Read the finished game before any await: leaving the victory screen
        // clears the players, and a save that reads them afterwards is lost.
        const humanPlayer = players.value.find(p => !p.isBot)
        if (!humanPlayer) return

        const stats = playerStats.value[humanPlayer.id]
        if (!stats) return
        const s = { ...stats }

        const duration = Math.round((Date.now() - gameStartTime.value) / 1000)
        let result: 'won' | 'lost' | 'eliminated' = 'lost'
        if (winnerId.value === humanPlayer.id) result = 'won'
        else if (humanPlayer.isEliminated) result = 'eliminated'

        const gameId = dailyDate.value ? `daily-${dailyDate.value}` : `bot-${Date.now()}`
        const opponentCount = players.value.length - 1
        const cardsRemaining = humanPlayer.hand.length

        // Through a definer function, not a table insert: it owns user_id,
        // played_at and is_bot_game and clamps the stats (supabase/results-hardening.sql).
        const args = {
            p_game_id: gameId,
            p_result: result,
            p_opponent_count: opponentCount,
            p_cards_remaining: cardsRemaining,
            p_peak_cards: s.peakCards,
            p_draw_cards_played: s.drawCardsPlayed,
            p_wild_cards_played: s.wildCardsPlayed,
            p_cards_played_total: s.cardsPlayedTotal,
            p_skips_dealt: s.skipsDealt,
            p_swaps_made: s.swapsMade,
            p_draws_taken: s.drawsTaken,
            p_biggest_stack_survived: s.biggestStackSurvived,
            p_uno_calls: s.unoCalls,
            p_uno_penalties: s.unoPenalties,
            p_game_duration_secs: duration,
        }
        // A request error (server down, connection lost) is retried with the
        // same game id; a save that did land the first time answers
        // 'duplicate' (supabase/result-save-retries.sql), so nothing counts twice.
        // Answers like 'too_soon' come back as data and are not retried.
        let owner: string | undefined
        for (const wait of [...RESULT_RETRY_DELAYS_MS, null]) {
            // getSession, not getUser: the id is already held locally, and getUser
            // asks the auth server again before every result write. A read can
            // still fail while the auth server is down (it refreshes a token near
            // expiry first); that is a reason to wait, not a sign-out.
            const { data: { session }, error: sessionError } = await supabase.auth.getSession()
            if (!sessionError) {
                const user = session?.user?.id
                // record_bot_result files the game under whoever is signed in
                // now, so stop once nobody is, or someone else is.
                if (!user || (owner !== undefined && user !== owner)) return
                owner = user
                const { error } = await supabase.rpc('record_bot_result', args)
                if (!error) return
            }
            if (wait === null) return
            await new Promise(resolve => setTimeout(resolve, wait))
        }
    }

    // --- Daily resume ---
    //
    // A reload used to drop the daily and deal it again from the top, so a
    // player could learn the deal and replay it from memory. The game is saved
    // whenever it waits on the human, and each move the human commits is saved
    // before it runs; resuming restores the game and replays that move.

    // The human is being asked for a move and nothing is in flight.
    function isSettled(): boolean {
        if (gameState.value !== 'PLAYING' || isDealing.value || currentPlayer.value?.isBot !== false) return false
        return turnState.value === 'WAITING_FOR_ACTION' ? !actionInProgress.value : turnState.value.startsWith('CHOOSING_')
    }

    function dailySnapshot() {
        return {
            rngCalls, catchWillFire,
            players: players.value, deck: deck.value, discardPile: discardPile.value,
            currentPlayerIndex: currentPlayerIndex.value, direction: direction.value,
            drawStack: drawStack.value, turnLog: turnLog.value, currentColor: currentColor.value,
            rouletteTargetColor: rouletteTargetColor.value, pendingDrawnWildCard: pendingDrawnWildCard.value,
            pendingDiscardAllCards: pendingDiscardAllCards.value, swapInitiatorId: swapInitiatorId.value,
            hasCalledUno: hasCalledUno.value, catchableId: catchableId.value,
            actionInProgress: actionInProgress.value, turnState: turnState.value,
            stackingMode: stackingMode.value, playerStats: playerStats.value, gameStartTime: gameStartTime.value,
        }
    }
    type DailyGame = ReturnType<typeof dailySnapshot>

    const humanMoves = {
        playerActionPlayCard, drawCardsForCurrentPlayer, swapHands, skipSwap,
        setRouletteColor, playDrawnWildCard, selectDiscardAllTop,
    }
    type HumanMove = { name: keyof typeof humanMoves; args: unknown[] }

    function saveDaily(move?: HumanMove) {
        if (dailyDate.value) saveDailyProgress({ date: dailyDate.value, game: dailySnapshot(), move })
    }

    watch([players, turnState, currentPlayerIndex, actionInProgress, catchableId, hasCalledUno, isDealing], () => {
        if (!isSettled()) return
        replayCaught = false
        saveDaily()
    }, { deep: true })

    // A pounce that lands mid-move is on no save yet: mark the saved move, so
    // replaying it brings the pounce back.
    function noteDailyCatch() {
        const saved = dailyDate.value ? loadDailyProgress<DailyGame, HumanMove>() : null
        if (saved?.move) saveDailyProgress({ ...saved, caught: true })
    }

    // One live copy of the daily: another tab saving it means this copy is
    // stale, and playing on would let a move be tried in one tab and made
    // differently in the other.
    if (typeof window !== 'undefined') {
        window.addEventListener('storage', (e) => {
            if (e.key === DAILY_PROGRESS_KEY && dailyDate.value && gameState.value === 'PLAYING') returnToLobby()
        })
    }

    // What the UI calls for the human's moves. Bot turns and the store's own
    // follow-ups call the plain functions, so only a human move is saved.
    function humanMove<K extends keyof typeof humanMoves>(name: K): (typeof humanMoves)[K] {
        const run = humanMoves[name] as (...args: unknown[]) => void
        return ((...args: unknown[]) => {
            if (isSettled()) saveDaily({ name, args })
            run(...args)
        }) as (typeof humanMoves)[K]
    }

    /** Reopen today's daily where it was left. False when there is none. */
    function resumeDaily(): boolean {
        const saved = loadDailyProgress<DailyGame, HumanMove>()
        if (!saved) return false
        const g = saved.game
        dealGeneration++
        closeCatchWindow()
        dailyDate.value = saved.date
        practiceDate.value = null
        hostRng = dailyRng(saved.date, g.rngCalls)
        warmGame = false
        spStartedAt = Date.now()
        botProfiles.value = Object.fromEntries(g.players.filter(p => p.isBot).map(p => [p.id, dailyBot()]))
        players.value = g.players
        deck.value = g.deck
        discardPile.value = g.discardPile
        currentPlayerIndex.value = g.currentPlayerIndex
        direction.value = g.direction
        drawStack.value = g.drawStack
        turnLog.value = g.turnLog
        currentColor.value = g.currentColor
        rouletteTargetColor.value = g.rouletteTargetColor
        pendingDrawnWildCard.value = g.pendingDrawnWildCard
        pendingDiscardAllCards.value = g.pendingDiscardAllCards
        swapInitiatorId.value = g.swapInitiatorId
        hasCalledUno.value = g.hasCalledUno
        actionInProgress.value = g.actionInProgress
        turnState.value = g.turnState
        stackingMode.value = g.stackingMode
        playerStats.value = g.playerStats
        gameStartTime.value = g.gameStartTime
        isDealing.value = false
        pendingDealCard.value = null
        suppressDiscardSlam.value = false
        lastPlay.value = null
        winnerId.value = null
        gameState.value = 'PLAYING'
        replayCaught = saved.caught === true
        const exposed = players.value.find(p => p.id === g.catchableId)
        if (exposed) armCatchWindow(exposed, g.catchWillFire)
        if (saved.move) (humanMoves[saved.move.name] as (...args: unknown[]) => void)(...saved.move.args)
        return true
    }

    return {
        gameState,
        turnState,
        deck,
        discardPile,
        players,
        currentPlayerIndex,
        direction,
        drawStack,
        dailyDate,
        practiceDate,
        botProfiles,
        turnLog,
        currentColor,
        winnerId,
        currentPlayer,
        topCard,
        rouletteTargetColor,
        pendingDrawnWildCard,
        pendingDiscardAllCards,
        showUnoButton,
        catchableId,
        catchNoUno,
        hasCalledUno,
        actionInProgress,
        suppressDiscardSlam,
        lastPlay,
        stackingMode,
        preferredStackingMode,
        playerStats,
        setStackingMode,
        initializeGame,
        drawCardFromDeck,
        drawCardToHand,
        playCard,
        applyCardEffect,
        rotateHands,
        drawCardsForCurrentPlayer: humanMove('drawCardsForCurrentPlayer'),
        swapHands: humanMove('swapHands'),
        skipSwap: humanMove('skipSwap'),
        playerActionPlayCard: humanMove('playerActionPlayCard'),
        executeRouletteDraw,
        setRouletteColor: humanMove('setRouletteColor'),
        playDrawnWildCard: humanMove('playDrawnWildCard'),
        selectDiscardAllTop: humanMove('selectDiscardAllTop'),
        callUno,
        isDealing,
        pendingDealCard,
        dealInitialCards,
        returnToLobby,
        resumeDaily,
    }

    function setRouletteColor(color: CardColor) {
        if (engine.setRouletteColor(engineState, color)) {
            executeRouletteDraw()
        }
    }

    function playDrawnWildCard(color: CardColor) {
        if (turnState.value !== 'CHOOSING_DRAWN_WILD_COLOR') return
        const card = pendingDrawnWildCard.value
        if (!card) return
        pendingDrawnWildCard.value = null
        turnState.value = 'WAITING_FOR_ACTION'
        playerActionPlayCard(card, color)
    }

    function selectDiscardAllTop(topCardId: string) {
        const ev = engine.selectDiscardAllTop(engineState, topCardId, hostRng)
        applyEvents(ev)
    }
})
