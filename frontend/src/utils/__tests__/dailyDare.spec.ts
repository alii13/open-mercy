import { afterEach, describe, expect, it, vi } from 'vitest'
import { dareTiming, dareVerdict, getTakenDare, replyMessage, saveTakenDare } from '../dailyDare'

describe('dareVerdict, from the friend who took the dare', () => {
    it('beats a slower clear', () => {
        expect(dareVerdict('Aman', 19, 15)).toEqual({ title: 'YOU BEAT AMAN', line: 'You cleared it in 15 moves. Aman took 19.' })
    })

    it('loses to a faster clear, and says it is the dare that was lost', () => {
        expect(dareVerdict('Aman', 19, 22).title).toBe('AMAN WINS THE DARE')
    })

    it('ties on the same number of moves', () => {
        expect(dareVerdict('Aman', 19, 19).title).toBe('TIED WITH AMAN')
    })

    it('loses when only the sender cleared it, naming what stopped the friend', () => {
        expect(dareVerdict('Aman', 19, 'mercy')).toEqual({ title: 'AMAN WINS THE DARE', line: 'Mercy got you. Aman cleared it in 19 moves.' })
        expect(dareVerdict('Aman', 19, 'bot').line).toBe('Terminator beat you. Aman cleared it in 19 moves.')
    })

    it('wins with any clear when the sender did not clear it', () => {
        expect(dareVerdict('Aman', 'bot', 30)).toEqual({ title: 'YOU BEAT AMAN', line: 'You cleared it in 30 moves. Terminator beat Aman.' })
    })

    it('calls it for nobody when neither cleared it', () => {
        expect(dareVerdict('Aman', 'mercy', 'mercy').line).toBe("Mercy got you both. Tomorrow's deal is a new shuffle.")
        expect(dareVerdict('Aman', 'bot', 'mercy')).toEqual({ title: 'NOBODY CLEARED IT', line: "Neither of you cleared it. Tomorrow's deal is a new shuffle." })
    })

    it('lets a long name wrap after an underscore in the title', () => {
        expect(dareVerdict('Raja_Iyer', 19, 15).title).toBe('YOU BEAT RAJA_​IYER')
    })
})

describe('replyMessage, sent back to the dare sender', () => {
    it('reports both scores on a win', () => {
        expect(replyMessage(19, 15)).toBe("I cleared today's Open Mercy deal in 15 moves. You took 19.")
    })

    it('concedes a slower clear', () => {
        expect(replyMessage(19, 22)).toBe("You win this one. I cleared today's Open Mercy deal in 22 moves. You did it in 19.")
    })

    it('says what stopped each side', () => {
        expect(replyMessage(19, 'mercy')).toBe("Mercy got me on today's Open Mercy deal. Your 19 stands.")
        expect(replyMessage('bot', 22)).toBe("I cleared today's Open Mercy deal in 22 moves. Terminator beat you.")
    })
})

describe('dareTiming, the link date against the reader’s own today', () => {
    it('is playable on the same date', () => {
        expect(dareTiming('2026-11-30', '2026-11-30')).toBe('today')
    })

    it('has ended once the reader has moved past it', () => {
        expect(dareTiming('2026-11-29', '2026-11-30')).toBe('ended')
    })

    it('is ahead for a reader whose day has not reached it yet', () => {
        expect(dareTiming('2026-12-01', '2026-11-30')).toBe('ahead')
    })
})

describe('a taken dare', () => {
    afterEach(() => vi.unstubAllGlobals())

    it("attaches only to the daily of its own date, so yesterday's dare never scores today's game", () => {
        const saved = new Map<string, string>()
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => saved.get(k) ?? null,
            setItem: (k: string, v: string) => { saved.set(k, v) },
        })
        saveTakenDare({ date: '2026-11-30', code: 'AB12CD', name: 'Aman', uid: null, run: 19 })

        expect(getTakenDare('2026-11-30')?.run).toBe(19)
        expect(getTakenDare('2026-12-01')).toBeNull()
    })
})
