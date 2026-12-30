/**
 * The daily reminder in the iPhone and Android apps. Their web views have no
 * web push, so the phone keeps its own schedule: every finished game and every open replaces it
 * with a fresh plan (utils/appReminderPlan.ts). The server only keeps a record
 * of the plan and scores the wordings by who played (supabase/app-reminders.sql).
 *
 * useReminders.ts is the front door; it hands over to this file in the app.
 */
import { computed, ref } from 'vue'
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { LocalNotificationsPlugin } from '@capacitor/local-notifications'
import { useRetentionStore } from '../stores/retentionStore'
import { reminderHour } from '@reminderHours'
import type { PlannedReminder } from '../utils/appReminderPlan'
import { markReminderAnswered } from '../utils/reminderAsk'
import { track } from '../utils/analytics'

export const inApp = Capacitor.isNativePlatform()
const android = Capacitor.getPlatform() === 'android'

// By name, as analytics.ts does: the package's web half stays out of the site.
const phone = inApp ? registerPlugin<LocalNotificationsPlugin>('LocalNotifications') : null

const ON_KEY = 'om_app_reminders'
const SEED_KEY = 'om_app_reminder_seed'
/** The plan the phone holds, the wordings that already went out, and the scores. */
const LOG_KEY = 'om_app_reminder_log'
const RECENT_KEPT = 10
const CHANNEL = 'daily'

function read(key: string): string | null {
    try { return localStorage.getItem(key) } catch { return null }
}

function write(key: string, value: string): void {
    try { localStorage.setItem(key, value) } catch { /* storage blocked: reminders stay off */ }
}

interface ReminderLog {
    planned: { at: number; variant: string; day: string; late: boolean }[]
    /** Oldest first. */
    recent: string[]
    /** The last day a usual reminder went out. */
    sentOn: string | null
    scores: Record<string, number>
    /** The plan the server last took, as text. */
    logged: string | null
}

function readLog(): ReminderLog {
    const empty: ReminderLog = { planned: [], recent: [], sentOn: null, scores: {}, logged: null }
    try {
        const log = { ...empty, ...JSON.parse(read(LOG_KEY) ?? '{}') as Partial<ReminderLog> }
        const now = Date.now()
        const fired = log.planned.filter(p => p.at <= now)
        return {
            ...log,
            planned: log.planned.filter(p => p.at > now),
            recent: [...log.recent, ...fired.map(p => p.variant)].slice(-RECENT_KEPT),
            sentOn: fired.filter(p => !p.late).pop()?.day ?? log.sentOn,
        }
    } catch {
        return empty
    }
}

// supabase/app-reminders.sql has not been run yet, so stop asking until the next launch.
let logMissing = false

/** Tells the server the new plan and brings back the scores. Only when what is still to come changed. */
async function sendPlan(reminders: PlannedReminder[], streak: number): Promise<void> {
    const text = reminders.map(r => `${r.at.getTime()} ${r.variant}`).join()
    const held = (readLog().logged ?? '').split(',').filter(r => parseInt(r) > Date.now()).join()
    if (logMissing || text === held) return
    const { supabase } = await import('../lib/supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    const { data, error } = await supabase.rpc('log_app_reminders', {
        p_plan: reminders.map(r => ({
            day: r.day, late: r.late, fire_at: r.at.toISOString(), variant: r.variant, days_away: r.daysAway, streak, hour: r.at.getHours(),
        })),
    })
    if (error) {
        // Anything else is a passing fault, and the next plan tries again.
        logMissing = error.code === 'PGRST202'
        return
    }
    write(LOG_KEY, JSON.stringify({ ...readLog(), logged: text, scores: data ?? {} }))
}

// In order, and never awaited by the phone's own schedule: a slow network must
// not keep an outdated reminder alive.
let logging: Promise<void> = Promise.resolve()
function logPlan(reminders: PlannedReminder[], streak: number): void {
    logging = logging.then(() => sendPlan(reminders, streak)).catch(err => console.warn('reminders: log failed', err))
}

function seed(): string {
    const held = read(SEED_KEY)
    if (held) return held
    const made = crypto.randomUUID()
    write(SEED_KEY, made)
    return made
}

export const appPermission = ref<NotificationPermission | null>(null)
export const appRemindersOn = ref(false)

/** The hour reminders go out: when the player usually plays. */
export const usualReminderHour = computed(() => reminderHour(useRetentionStore().usualHour ?? new Date().getHours()))

async function plan(): Promise<void> {
    if (!phone) return
    const { display } = await phone.checkPermissions()
    // Up to Android 12 an app may notify from the start, so "granted" only counts once the player has chosen.
    const chosen = read(ON_KEY) !== null
    appPermission.value = display === 'denied' || (display === 'granted' && chosen) ? display : 'default'
    appRemindersOn.value = display === 'granted' && read(ON_KEY) === '1'
    // Checked before schedule(), which would otherwise raise iOS's one-time prompt by itself.
    const log = readLog()
    if (!appRemindersOn.value) {
        // Turned off in the phone's own settings. Left queued, these could go out after it is turned on again.
        if (display === 'denied' && log.planned.length) {
            track('reminder_blocked', { variant: log.recent[log.recent.length - 1] ?? 'none' })
            await clearQueue()
        }
        // Does nothing once the server has it; until then every open tries again.
        logPlan([], 0)
        return
    }

    // The wording is only needed here, and dailyChallenge reaches lib/supabase, which throws without env in specs.
    const [{ planReminders }, { lastDailyRecord }] = await Promise.all([import('../utils/appReminderPlan'), import('../utils/dailyChallenge')])
    const r = useRetentionStore()
    const reminders = planReminders({
        streak: { streak: r.currentStreak, lastPlayed: r.lastPlayedDate, shieldUsedOn: r.shieldUsedOn },
        hour: usualReminderHour.value,
        lastDeal: lastDailyRecord(),
        seed: seed(),
        scores: log.scores,
        recent: log.recent,
        sentOn: log.sentOn,
    }, new Date())
    await phone.cancelAll()
    // One already on the lock screen was written for a player who had not come back.
    await phone.removeAllDeliveredNotifications()
    // The name players see in Android's notification settings. Android 7 has no channels and needs none.
    if (android) await phone.createChannel({ id: CHANNEL, name: 'Daily reminder', vibration: true }).catch(() => {})
    if (reminders.length) await phone.schedule({
        notifications: reminders.map(({ id, at, title, body, variant }) => ({
            id, title, body,
            schedule: {
                // Wall-clock parts, not an instant: "ends at midnight" has to hold after a flight too.
                // Android gets the instant, because the plugin there repeats wall-clock parts every year.
                ...(android ? { at } : { on: { year: at.getFullYear(), month: at.getMonth() + 1, day: at.getDate(), hour: at.getHours(), minute: at.getMinutes() } }),
                // Android holds alarms back while the phone lies still, as it does in the evening.
                allowWhileIdle: true,
            },
            sound: 'default',
            // No banner over a game in progress.
            foreground: false,
            threadIdentifier: 'daily',
            extra: { variant },
            // Exact by default, which would send the player to Android's alarm settings to allow it.
            // largeBody: without it Android cuts the text after one line.
            ...(android && { channelId: CHANNEL, isExactNotification: false, largeBody: body }),
        })),
    })
    // Read again: the server may have answered the last plan meanwhile.
    write(LOG_KEY, JSON.stringify({ ...readLog(), planned: reminders.map(({ at, variant, day, late }) => ({ at: at.getTime(), variant, day, late })) }))
    logPlan(reminders, r.effectiveStreak)
}

async function clearQueue(): Promise<void> {
    await phone?.cancelAll()
    write(LOG_KEY, JSON.stringify({ ...readLog(), planned: [] }))
}

// One plan at a time: two at once could leave a reminder from the older plan behind.
let planning: Promise<void> = Promise.resolve()
export function planAppReminders(): Promise<void> {
    planning = planning.then(plan).catch(err => console.warn('reminders: plan failed', err))
    return planning
}

/** Raises the phone's permission prompt, which iOS shows once ever, so only ever call this after a finished game or from the switch in settings. */
export async function enableAppReminders(): Promise<'on' | 'denied' | 'failed'> {
    if (!phone) return 'failed'
    try {
        const { display } = await phone.requestPermissions()
        if (display !== 'granted') {
            appPermission.value = 'denied'
            track('reminder_denied', {})
            return 'denied'
        }
        write(ON_KEY, '1')
        await planAppReminders()
        if (!appRemindersOn.value) return 'failed'
        track('reminder_on', {})
        return 'on'
    } catch (err) {
        console.warn('reminders: enable failed', err)
        return 'failed'
    }
}

/** Long enough to see who won before the prompt covers it. */
const ASK_DELAY_MS = 2000

/**
 * Asks after a finished game, with nothing but the phone's own prompt. The
 * returned call takes it back for a player who moves on first. A no is final:
 * Android would show the prompt a second time.
 */
export function askAfterGame(mode: 'sp' | 'mp'): () => void {
    let gone = false
    const timer = setTimeout(async () => {
        if (!phone) return
        const { display } = await phone.checkPermissions()
        if (gone || display === 'denied' || document.visibilityState !== 'visible') return
        // Up to Android 12 the phone allows notifications from the start and has no prompt to show.
        if (display !== 'granted') track('reminder_ask_shown', { mode })
        if (await enableAppReminders() === 'denied') markReminderAnswered()
    }, ASK_DELAY_MS)
    return () => {
        gone = true
        clearTimeout(timer)
    }
}

export async function disableAppReminders(): Promise<void> {
    write(ON_KEY, '0')
    appRemindersOn.value = false
    await planning
    const { recent } = readLog()
    // Which wording was the last one before they had enough.
    track('reminder_off', { variant: recent[recent.length - 1] ?? 'none' })
    await clearQueue().catch(err => console.warn('reminders: cancel failed', err))
    logPlan([], 0)
}

/**
 * Call once at launch. `onTap` gets the wording's id, including from the tap
 * that launched the app: the plugin holds that one until someone listens.
 */
export function startAppReminders(onTap: (variant: string | null) => void): void {
    if (!phone) return
    void phone.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
        if (actionId !== 'tap') return
        const variant: unknown = notification.extra?.variant
        onTap(typeof variant === 'string' ? variant : null)
    })
    void planAppReminders()
    // The phone keeps the app's page alive for days, so coming back is not a launch.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void planAppReminders()
    })
}
