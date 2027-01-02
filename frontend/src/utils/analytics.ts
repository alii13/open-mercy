/**
 * GA4 gameplay events, sent through the gtag loaded in index.html.
 * No-op when gtag is absent (ad blockers, dev, tests) — analytics must
 * never break or slow the game.
 *
 * Event dictionary (all custom, snake_case, params are GA4-safe):
 *   page_view          { page_title, page_path }  — virtual, per screen
 *   mp_room_created    { rules, visibility }
 *   mp_room_joined     { method: created|code|link|quick_match|restore|live|table }
 *   mp_join_failed     { reason: <server message>|ws_closed_<code>|timeout|unknown, attempt: 1|2 }
 *   mp_restore_expired {}  — a stored room was gone on reload. Expected, not a
 *                            failure: rooms are GC'd once empty. Kept out of
 *                            mp_join_failed so that metric means "a join the
 *                            player asked for did not work".
 *   mp_game_started    { players, rules, rematch }
 *   mp_game_load_failed {}  — the game screen still failed to load after 3
 *                            retries, so the player got the Reload screen
 *                            (sp_game_load_failed: the same for a bot game)
 *   mp_game_finished   { players, result: won|lost, duration_seconds, rules }
 *   mp_room_left       { phase: lobby|playing|finished, seconds_in_room }
 *   mp_lobby_rescue_taken { players }  — a solo waiter moved to a room that
 *                            already had company, instead of leaving
 *   table_link_sent    { from: table|early|result } - a player's permanent link, or a friend calling the host
 *   table_bots_while_waiting {} - a friend came before the host and went to play bots
 *   mp_spectate_start  {}
 *   mp_spectate_end    { seconds }
 *   mp_spectate_rematch_joined {}
 *   sp_game_started    { rules, warm_up }  — warm_up: a newcomer's first few
 *                            games, played against loosened dials (engine/bot.ts)
 *   sp_game_finished   { result: won|lost, duration_seconds, rules, warm_up }
 *   voice_joined       {}
 *   voice_left         { duration_seconds }
 *   share              { method: whatsapp|x, content_type: sp_win|mp_win }
 *   profile_shared     {}
 *   daily_started      { entry_point: lobby|game_over|reminder|dare }
 *   daily_finished     { result: won|lost|eliminated, turns }
 *   daily_replay_started { entry_point: lobby|game_over } — today's deal again, for practice
 *   dare_sent          { from: result|lobby|reply, method: shared|copied }
 *   dare_opened        { timing: today|ended|ahead, played } — a friend opened a dare link
 *   dare_played        { sender_cleared } — they started the deal from it
 *   dare_result        { cleared, sender_cleared } — their daily ended on the head-to-head
 *   app_update_found   { kind: available|required } — iPhone app: the App Store has a newer version
 *   app_update_opened  { kind: available|required } — they tapped UPDATE
 *   app_ask_shown      { mode: sp|mp } — iPhone browser, and Android once Google Play is live: the game-over card offered the app
 *   app_ask_tapped     { mode: sp|mp } — they tapped GET THE APP
 *   tester_invite_shown   { phase: invite|join|install|download } — Android browser: the invite to test the app, also when opened from the lobby row (join only there)
 *   tester_link_tapped    {} — the Android beta row in the lobby, which opens the steps
 *   tester_group_opened   {} — they opened the testers' Google Group
 *   tester_install_opened {} — they opened Google's "Become a tester" page
 *   tester_download_opened {} — they opened the app on Google Play from the last step
 *   tester_invite_skipped { phase: invite|join|install } — "Not now" or "I'll do it later"
 *   rate_ask_shown     { mode: sp|mp } — iPhone app: a won game showed the Rate Open Mercy card
 *   rate_ask_tapped    { mode: sp|mp } — they tapped RATE IT (opens the App Store review page)
 *   rate_menu_tapped   {} — they tapped Rate Open Mercy in the lobby menu
 *   rank_trophy_shown  { tier, mode: sp|mp, view: 3d|picture } — a guest's new rank on the trophy screen;
 *                        sign-ups it starts are guest_claim_completed with from: rank
 *   rank_trophy_skipped { tier } — "Not now"
 *   rank_trophy_signed { tier } — the name was engraved after sign-in
 *   bot_defeated       { bot_id, rung: 1..8 }
 *   play_clicked       { method: guest }
 *   rename_suggestions_shown { count }  — a rename was refused and free names
 *                            were offered. Pairs with the next one: the
 *                            tap-through rate is the only verdict on whether
 *                            suggesting names beat just reporting the refusal.
 *   rename_suggestion_taken  {}  — one of them was tapped
 *   signin_failed      { message }
 *   signin_retry       {}
 *   support_shown      { surface: game_over } — web only: the coffee link showed after a win
 *   support_tapped     { surface: game_over|settings|lobby } — they opened the Buy Me a Coffee page
 *   leaderboard_tab_viewed { tab: daily|weekly|alltime }
 *   leaderboard_filtered   { country: <ISO-3166 alpha-2>|global }
 *   avatar_saved       {}  - a claimed player saved a profile photo
 *   avatar_removed     {}  - and removed it
 *   profile_socials_saved { x, instagram }  - saved their handles; each is true when set
 *   profile_social_opened { network: x|instagram, own }  - tapped a handle on a profile
 *   profile_country_changed { from, to: <ISO-3166 alpha-2> }  - used their one country change
 *   profile_play_together {}  - invited a player from their profile
 *
 * Daily reminders. The iPhone and Android apps plan their own on the phone; the sends and what
 * came of them are in the app_reminders table (supabase/app-reminders.sql). On the web (web push,
 * game-server/src/push.ts), shown over asked is the opt-in rate; opened per `variant` over push_sends.sent per variant is the
 * click rate of each wording, and push_sends 'unsubscribed' is the turn-off
 * count. `variant` must be a registered custom dimension to split by wording.
 *   reminder_ask_shown { mode: sp|mp }  - the game-over card asked; in the apps, the phone's own prompt came up
 *   reminder_ios_shown { mode: sp|mp }  - an iPhone tab was told to Add to Home
 *                        Screen instead (kept apart: it can never become reminder_on)
 *   reminder_ios_noted {}               - "Got it" on the iPhone note
 *   reminder_on        {}               - subscribed (card, phone prompt or settings)
 *   reminder_denied    {}               - the browser or phone prompt was refused
 *   reminder_skipped   {}               - "No thanks" on the card
 *   reminder_off       { variant }      - switched off in settings; in the app, variant is the last wording sent
 *   reminder_blocked   { variant }      - the apps: notifications were turned off in the phone's settings; variant is the last wording sent
 *   reminder_opened    { variant }      - a reminder was tapped
 *
 * What's New. The card trio is the whole evidence base for the loud-or-quiet
 * call that every release has to make (see "Shipping updates to players" in
 * CLAUDE.md): shown is the denominator, taken over shown is whether the card
 * earned the interruption, dismissed over shown is whether it annoyed people.
 * Without them "at most one loud card per quarter" is a guess, not a rule.
 *   whatsnew_opened        { unread }        — panel opened, unread at that moment
 *   whatsnew_entry_clicked { entry_id }      — an entry's deep link was taken
 *   whatsnew_changelog_opened {}             — "see everything that changed"
 *   release_card_shown     { entry_id }      — a loud card became visible
 *   release_card_taken     { entry_id }      — its CTA was pressed
 *   release_card_dismissed { entry_id }      — X or "not now"
 *
 * Inbox (supabase/inbox.sql). message_id is the inbox_messages uuid.
 *   inbox_opened          { unread }        — envelope tapped, unread at that moment
 *   inbox_message_opened  { message_id }    — a message was opened
 *   inbox_button_clicked  { message_id }    — a message's button was taken
 *   inbox_notification_opened { kind, count } — follow|invite|message: something a player did was opened
 *
 * Mercy Cup (supabase/mercy-cup.sql). cup is the cup number.
 *   cup_card_opened       { cup, state: open|in|chasing|closed } — lobby card tapped
 *   cup_countdown_opened  { cup }           — the countdown card tapped before the race opens
 *   cup_timeline_opened   { cup }           — See all opened on the race timeline
 *   cup_rules_opened      { cup }           — How it works opened on the cup board
 *   cup_checked_in        { cup, round, answer } — CHECK IN tapped; answer is the SQL's reply
 *   cup_register_opened   { cup }           — a guest in the knockout opened the register step
 *   cup_table_opened      { cup, round }    — GO TO MY TABLE tapped
 *   cup_table_watched     { cup, round }    — a cup table opened from the knockout board
 *   cup_vote_cast         { round }         — a viewer backed a player at a cup table
 *   cup_followed          { cup, answer }   — FOLLOW THE KNOCKOUT tapped; answer is the SQL's reply
 *   cup_follow_register_opened { cup }      — a guest tapped REGISTER TO FOLLOW
 *   cup_boost_started     { cup, place, from: result|card|profile } — a podium player started their 2x
 *   cup_medal_shown       { cup, show }     — the show-on-profile switch was flipped
 *   cup_announce_shown    { cup }           — the cup announcement opened in the lobby
 *   cup_announce_play     { cup }           — PLAY NOW on its last slide
 *   cup_announce_closed   { cup, slide, how: not_now|got_it|backdrop|escape } — closed on slide 1, 2 or 3
 *
 * The same card asking a question. `poll_shown` is the denominator: an answer
 * rate is the only way to tell a poll people ignored from one nobody was
 * shown, and the vote table cannot tell them apart on its own.
 *   poll_shown    { poll_id }          — a question became visible
 *   poll_answered { poll_id, choice }  — an option was pressed
 *   poll_skipped  { poll_id }          — X, with no answer
 *   poll_vote_failed { poll_id }       — the answer never reached the table. An
 *                            insert that fails silently reads in the tally as
 *                            nobody answering, which is the one reading that
 *                            must never be a guess.
 *
 * Announcements (supabase/announcements.sql). One event per answer, so GA
 * counts each without a custom definition. `announcement_shown` is the
 * denominator. `phase` is early (before the points start) or live. The exact
 * joins and skips are also in announcement_players.
 *   announcement_shown   { announcement_id, phase }  — the modal opened
 *   announcement_joined  { announcement_id, phase }  — the button was tapped
 *   announcement_skipped { announcement_id, phase }  — "Not now"
 *   announcement_closed  { announcement_id, phase }  — tapped after it ended, or after two skips
 *   announcement_discord { announcement_id, phase }  — the Discord invite under "You're in"
 *
 * Follows (supabase/follow.sql). `from` is the screen the button was on
 * (FollowFrom in composables/useFollow.ts): profile|list|recent|result|table|alert|chat
 *   player_followed       { from, claimed? } — claimed: it finished after a guest claimed
 *   player_follow_stopped { from, why }      — pressed, and refused: register_first is a guest sent to claim
 *   player_unfollowed     { from }
 *   chat_opened_from_profile {}                — Message tapped on a profile or in Following
 *   chat_request_answered { how: accept|delete } — someone new's message was answered
 *
 * Guest claim funnel. `method` on the completion is what makes the email and
 * Google paths comparable — the whole point of instrumenting them. `from` is
 * the button the claim started from (ClaimFrom in composables/useAccountModal.ts):
 *   lobby|menu|streak|result|cup|photo|account|follow|rank
 *   guest_claim_started        { from }            — email form sent
 *   guest_claim_email_sent     {}                  — confirmation dispatched
 *   guest_claim_email_exists   {}                  — email belongs to someone else
 *   guest_claim_google_started { from }            — handed off to Google
 *   guest_claim_google_taken   {}                  — that Google account is taken
 *   guest_claim_completed      { method: email|google|apple, from }  — apple: iOS app only
 *
 * Moving an email account to a new address (settings drawer):
 *   email_change_sent          {}                  — links mailed to the old and new address
 *   email_change_completed     {}                  — the new address landed in this browser
 *
 * Deleting an account (account menu):
 *   account_deleted            {}                  — sent after the server delete succeeds
 */

import { Capacitor, registerPlugin } from '@capacitor/core'
import type { ConsentStatus, ConsentType, FirebaseAnalyticsPlugin } from '@capacitor-firebase/analytics'
import { detectedCountry } from './country'

/**
 * GA4 reads these parameter names as attribution, whatever event carries them,
 * and rewrites the session's traffic source with the value. `daily_started`
 * shipped with `source: 'lobby'` and filed 309 sessions in one week under a
 * referrer called "lobby" - about a fifth of all traffic, with the real
 * referrer lost. Name a parameter `entry_point`, `origin_surface`, anything
 * but these.
 */
type Params = Record<string, string | number | boolean | undefined>

/*
 * The iOS and Android apps send through Firebase Analytics, which reports into
 * the same GA4 property with the app's platform: gtag sends nothing from the
 * iOS app's capacitor:// page. The plugin is registered here by name rather
 * than imported, because its own entry bundles a web build that needs the
 * Firebase web SDK, which the site does not use.
 */
const firebase = Capacitor.isNativePlatform() ? registerPlugin<FirebaseAnalyticsPlugin>('FirebaseAnalytics') : null

/*
 * The website keeps analytics cookieless in the EEA, UK and Switzerland (the
 * Consent Mode default in index.html, same list) and asks nobody. The apps
 * start with analytics storage denied (Info.plist, AndroidManifest.xml) and
 * grant it only once the player's country is known to be outside them.
 */
const CONSENT_REGIONS = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH'])
if (firebase) {
    void detectedCountry()
        .then(country => {
            if (!country || CONSENT_REGIONS.has(country)) return
            return firebase.setConsent({ type: 'ANALYTICS_STORAGE' as ConsentType, status: 'GRANTED' as ConsentStatus })
        })
        .catch(() => { /* analytics never breaks the game */ })
}

// Booleans become "true"/"false", as gtag sends them: Firebase on Android takes
// no booleans, and on iOS they would arrive as 1/0.
function definedOnly(params?: Params): Record<string, string | number> {
    const out: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) out[k] = typeof v === 'boolean' ? String(v) : v
    return out
}

export function track(event: string, params?: Params): void {
    if (firebase) {
        void firebase.logEvent({ name: event, params: definedOnly(params) }).catch(() => { /* analytics never breaks the game */ })
        return
    }
    if (typeof window === 'undefined') return
    const g = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag
    if (typeof g !== 'function') return
    try {
        g('event', event, params)
    } catch { /* analytics never breaks the game */ }
}

/**
 * Attach the Supabase user id to every subsequent event.
 *
 * Without this GA4 identifies people by its own cookie, which Safari caps at
 * seven days — a returning Safari player is counted as a brand new one, so
 * D7 and D30 cohort retention read near zero no matter how the game performs.
 * Guests get an id too: anonymous sign-in mints one and claiming an account
 * keeps it, so a player's history survives the conversion.
 *
 * Pass null on sign-out, or GA keeps stitching the next player to the last one.
 */
export function setAnalyticsUser(userId: string | null): void {
    if (firebase) {
        void firebase.setUserId({ userId }).catch(() => { /* analytics never breaks the game */ })
        return
    }
    if (typeof window === 'undefined') return
    const g = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag
    if (typeof g !== 'function') return
    try {
        g('set', { user_id: userId })
    } catch { /* analytics never breaks the game */ }
}

/** Virtual page view for a screen change (this SPA has no router). */
export function trackScreen(screen: string): void {
    // Apps report screens as screen_view, the GA4 app event, not page_view.
    if (firebase) {
        void firebase.setCurrentScreen({ screenName: screen }).catch(() => { /* analytics never breaks the game */ })
        return
    }
    track('page_view', { page_title: screen, page_path: `/${screen}` })
}
