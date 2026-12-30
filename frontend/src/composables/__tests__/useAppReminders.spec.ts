import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const phone = {
    checkPermissions: vi.fn(), requestPermissions: vi.fn(), schedule: vi.fn(), cancelAll: vi.fn(),
    removeAllDeliveredNotifications: vi.fn(), addListener: vi.fn(), createChannel: vi.fn(),
}
let platform = 'ios'
vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => platform }, registerPlugin: () => phone,
}))
const rpc = vi.fn()
vi.mock('../../lib/supabase', () => ({
    supabase: { auth: { getSession: async () => ({ data: { session: {} } }) }, rpc },
}))
vi.mock('../../utils/analytics', () => ({ track: () => {} }))

const stored = new Map<string, string>()
vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {} })
vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => { stored.set(k, v) },
    removeItem: (k: string) => { stored.delete(k) },
})

/** The server is told in the background, so give it a moment. */
const settled = () => new Promise(r => setTimeout(r, 20))

async function setup(display: 'prompt' | 'granted' | 'denied') {
    phone.checkPermissions.mockResolvedValue({ display })
    phone.requestPermissions.mockResolvedValue({ display })
    phone.schedule.mockResolvedValue({ notifications: [] })
    phone.cancelAll.mockResolvedValue(undefined)
    phone.createChannel.mockResolvedValue(undefined)
    phone.removeAllDeliveredNotifications.mockResolvedValue(undefined)
    const { useRetentionStore } = await import('../../stores/retentionStore')
    useRetentionStore().recordGameResult({ won: true, cardsPlayed: 9, biggestStackSurvived: 0, unoCalls: 1, peakHand: 9, mode: 'sp' })
    return import('../useAppReminders')
}

describe('reminders in the apps', () => {
    beforeEach(() => {
        platform = 'ios'
        stored.clear()
        vi.clearAllMocks()
        rpc.mockResolvedValue({ data: {}, error: null })
        vi.resetModules()
        setActivePinia(createPinia())
    })

    // schedule() raises iOS's permission prompt by itself, and iOS shows it once ever.
    it('never reaches schedule() before the player said yes', async () => {
        const app = await setup('prompt')
        await app.planAppReminders()
        expect(phone.schedule).not.toHaveBeenCalled()
        expect(app.appPermission.value).toBe('default')
    })

    it('asks with the phone\'s own prompt a moment after a game, unless the player has moved on', async () => {
        const app = await setup('prompt')
        const { shouldAskReminder } = await import('../../utils/reminderAsk')
        vi.useFakeTimers()
        try {
            app.askAfterGame('sp')()
            await vi.advanceTimersByTimeAsync(10_000)
            expect(phone.requestPermissions).not.toHaveBeenCalled()
            expect(shouldAskReminder('default')).toBe(true)

            app.askAfterGame('sp')
            await vi.advanceTimersByTimeAsync(1_000)
            expect(phone.requestPermissions).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1_000)
            expect(phone.requestPermissions).toHaveBeenCalledTimes(1)
            // Android would show its prompt again after one no.
            expect(shouldAskReminder('default')).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })

    it('schedules after a yes, and replaces the old plan each time', async () => {
        const app = await setup('granted')
        expect(await app.enableAppReminders()).toBe('on')
        await app.planAppReminders()
        expect(phone.cancelAll).toHaveBeenCalledTimes(2)
        const { notifications } = phone.schedule.mock.calls[1]![0]
        expect(notifications).toHaveLength(7)
        // Wall-clock parts, so a flight does not turn 9:30 in the evening into the middle of the night.
        const hour = app.usualReminderHour.value
        expect(notifications[0].schedule).toMatchObject({ on: { hour, minute: 0 } })
    })

    it('hands a tapped reminder\'s wording to the app', async () => {
        const app = await setup('granted')
        const onTap = vi.fn()
        app.startAppReminders(onTap)
        const listener = phone.addListener.mock.calls[0]![1]
        listener({ actionId: 'tap', notification: { extra: { variant: 'two-back' } } })
        listener({ actionId: 'dismiss', notification: { extra: { variant: 'two-back' } } })
        expect(onTap.mock.calls).toEqual([['two-back']])
    })

    it('tells the server the plan once, not on every open', async () => {
        const app = await setup('granted')
        await app.enableAppReminders()
        await app.planAppReminders()
        await settled()
        expect(rpc).toHaveBeenCalledTimes(1)
        const [name, { p_plan }] = rpc.mock.calls[0]!
        expect(name).toBe('log_app_reminders')
        expect(p_plan.map((p: { days_away: number }) => p.days_away)).toEqual([1, 2, 3, 5, 7, 14, 30])
    })

    it('stays off after it is switched off, even with permission still granted', async () => {
        const app = await setup('granted')
        await app.enableAppReminders()
        await app.disableAppReminders()
        phone.schedule.mockClear()
        await app.planAppReminders()
        await settled()
        expect(phone.schedule).not.toHaveBeenCalled()
        expect(app.appRemindersOn.value).toBe(false)
        expect(rpc).toHaveBeenLastCalledWith('log_app_reminders', { p_plan: [] })
    })

    it('withdraws the plan later when the phone was offline after notifications were turned off', async () => {
        const app = await setup('granted')
        await app.enableAppReminders()
        await settled()
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
        phone.checkPermissions.mockResolvedValue({ display: 'denied' })
        await app.planAppReminders()
        await settled()
        expect(rpc).toHaveBeenCalledTimes(2)
        await app.planAppReminders()
        await app.planAppReminders()
        await settled()
        expect(rpc).toHaveBeenCalledTimes(3)
        expect(rpc).toHaveBeenLastCalledWith('log_app_reminders', { p_plan: [] })
    })

    it('keeps reminding when the server cannot take the plan', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no such function' } })
        const app = await setup('granted')
        expect(await app.enableAppReminders()).toBe('on')
        await settled()
        await app.planAppReminders()
        await settled()
        expect(phone.schedule).toHaveBeenCalledTimes(2)
        expect(rpc).toHaveBeenCalledTimes(1)
    })

    it('replaces and cancels without waiting for a server that never answers', async () => {
        rpc.mockReturnValue(new Promise(() => {}))
        const app = await setup('granted')
        await app.enableAppReminders()
        await app.planAppReminders()
        expect(phone.cancelAll).toHaveBeenCalledTimes(2)
    })

    it('withdraws a reminder it cancelled moments before it was due', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 6, 6, 18, 10) })
        const app = await setup('granted')
        await app.enableAppReminders()
        await settled()
        vi.setSystemTime(new Date(2027, 6, 7, 17, 59, 30))
        await app.planAppReminders()
        await settled()
        expect(rpc).toHaveBeenCalledTimes(2)
        expect(rpc.mock.calls[1]![1].p_plan.map((p: { days_away: number }) => p.days_away)).toEqual([2, 3, 5, 7, 14, 30])
        vi.useRealTimers()
    })

    it('clears what is queued when notifications were turned off in the phone\'s settings', async () => {
        const app = await setup('granted')
        await app.enableAppReminders()
        phone.checkPermissions.mockResolvedValue({ display: 'denied' })
        await app.planAppReminders()
        await settled()
        expect(phone.cancelAll).toHaveBeenCalledTimes(2)
        expect(rpc).toHaveBeenLastCalledWith('log_app_reminders', { p_plan: [] })
    })

    it('asks on an Android that allows notifications from the start', async () => {
        platform = 'android'
        const app = await setup('granted')
        await app.planAppReminders()
        expect(app.appPermission.value).toBe('default')
        expect(phone.schedule).not.toHaveBeenCalled()
        await app.enableAppReminders()
        expect(app.appPermission.value).toBe('granted')
    })

    // On Android the plugin sets an `on` schedule again for the next year each time it goes out.
    it('gives Android a moment, so a reminder goes out once', async () => {
        platform = 'android'
        vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 6, 6, 18, 10) })
        const app = await setup('granted')
        await app.enableAppReminders()
        vi.useRealTimers()
        const { schedule } = phone.schedule.mock.calls[0]![0].notifications[0]
        expect(schedule.on).toBeUndefined()
        expect(schedule.at).toEqual(new Date(2027, 6, 7, app.usualReminderHour.value))
    })

    it('never sends an Android player to the alarm settings', async () => {
        platform = 'android'
        const app = await setup('granted')
        await app.enableAppReminders()
        const { notifications } = phone.schedule.mock.calls[0]![0]
        expect(notifications.every((n: { isExactNotification?: boolean }) => n.isExactNotification === false)).toBe(true)
    })
})
