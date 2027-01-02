/**
 * What's New — the single source for the top-bar panel, the release card, and
 * /changelog. Shipped in the bundle rather than a table: every announcement is
 * a deploy anyway, so a table would only add a fetch, a policy, and a way for
 * the copy to drift from the code it describes.
 *
 * Newest first. Ids are ISO dates and must sort — the unread dot compares them
 * as strings. Never add an entry for a change that has not deployed; adding one
 * is what makes the dot appear.
 *
 * `level` is a per-entry decision the human makes at ship time, not a default
 * you pick. See "Shipping updates to players" in CLAUDE.md.
 *   quiet — panel entry and a dot. Almost everything.
 *   loud  — also fires a one-time card. Roughly one per quarter, for a change
 *           that alters what a player does. Needs `bodySignedOut` too.
 */

import type { Route } from '../utils/routes'
import publicTableImage from '../assets/public-table.jpg'
import badgesImage from '../assets/badges-card.jpg'
import friendChatImage from '../assets/friend-chat-card.jpg'
import followImage from '../assets/follow-card.jpg'

export type ChangelogLevel = 'quiet' | 'loud'
export type ChangelogTag = 'NEW' | 'IMPROVED' | 'FIXED'

export type ChangelogCta =
    | { label: string; route: Route }
    /** `brand` dresses the release card's button in that service's colour and logo. */
    | { label: string; href: string; brand?: 'discord' }
    /** The reader's own profile page, which no fixed route can name. */
    | { label: string; ownProfile: true }
    /** An element on the home screen, by id; from another page it goes home. */
    | { label: string; scrollTo: string }
    /** Sits the reader at the public table, the same as its TAKE A SEAT. */
    | { label: string; takeSeat: true }
    /** Opens the Mercy Cup announcement again; with no cup this week, the cup board. */
    | { label: string; cupAnnouncement: true }

export interface ChangelogEntry {
    /** ISO date, sortable. */
    id: string
    level: ChangelogLevel
    tag: ChangelogTag
    /** Verb first, under 50 characters. */
    title: string
    body: string
    /**
     * Only needed when `body` speaks to the reader about themselves — a rank,
     * a streak, "your". Most updates describe a feature and read the same
     * signed in or out, and those need nothing here: the card falls back to
     * `body`.
     */
    bodySignedOut?: string
    /** Optional. No link beats a link to the home page. */
    /** An app route, or `href` for a page outside the app (opens a new tab). */
    cta?: ChangelogCta
    /**
     * Overrides the CTA label for a signed-out reader. Same rule as
     * `bodySignedOut`: only when the normal label assumes an account
     * ("SEE YOUR RANK" means nothing without one).
     */
    ctaSignedOut?: string
    /**
     * A live number the card fetches for itself, so the announcement can name
     * the reader's own standing instead of a figure that goes stale in the
     * bundle. Declared by the entry because only the entry knows what number
     * makes its point.
     */
    stat?: 'alltime_rank'
    /** A picture for the release card, imported as an asset so it loads only when the card shows. */
    image?: string
}

export const CHANGELOG: ChangelogEntry[] = [
    {
        id: '2027-01-02',
        level: 'loud',
        tag: 'IMPROVED',
        title: 'Keep your flag when you travel',
        body: 'Your country no longer changes when you play from somewhere else. If it is wrong, tap the pencil next to it on your profile. You can change it once.',
        cta: { label: 'SEE YOUR PROFILE', ownProfile: true },
    },
    {
        id: '2027-01-01',
        level: 'quiet',
        tag: 'FIXED',
        title: 'See the table as soon as you sit down',
        body: 'Opening a room no longer shows a black screen while the table loads, and it gets there much faster on a slow connection. Setting Motion to Reduced now also stops the screen shaking on plus cards.',
    },
    {
        id: '2026-12-23',
        level: 'quiet',
        tag: 'FIXED',
        title: 'Stop bots drawing past a Color Roulette match',
        body: 'When you hit a bot with Color Roulette, it sometimes drew an extra card after finding the color and then played again before your turn. It now stops at the first match, and play moves on to the next player.',
    },
    {
        // Same day as the knockout guide: a full timestamp sorts after the plain date.
        id: '2026-12-19T15:00Z',
        level: 'loud',
        tag: 'NEW',
        title: 'Chat with everyone at your table',
        body: 'You can now type to the players in your game: in private rooms, at public tables and in the Mercy Cup. Reply to any message to quote it. Messages are gone when the game ends.',
        cta: { label: 'TAKE A SEAT', takeSeat: true },
    },
    {
        id: '2026-12-19',
        level: 'loud',
        tag: 'NEW',
        title: 'See how the Mercy Cup knockout works',
        body: 'Before each round, the Mercy Cup tab now tells you how many players go through, when to check in and when your table starts. All times are in your time zone, with UTC next to them.',
        cta: { label: 'SEE THE KNOCKOUT', route: { name: 'leaderboard', tab: 'cup' } },
    },
    {
        id: '2026-12-16',
        level: 'loud',
        tag: 'NEW',
        title: 'Follow players and message anyone',
        body: "Played someone good? Follow them, and they'll know right away. You can message anyone now, even if you've never played together. Your friends are still here. You just follow each other now.",
        cta: { label: 'FIND PLAYERS', route: { name: 'friends' } },
        image: followImage,
    },
    {
        id: '2026-12-14',
        level: 'loud',
        tag: 'NEW',
        title: 'Chat with friends, then play them',
        body: "That friend who beat you with a +10? Tell them, and ask for a rematch right there: send a room from the chat and they join in one tap. Plan tonight's game while they're offline, watch them type back, and see the moment they've read it. Chat is end-to-end encrypted, so only the two of you can read it, not even Open Mercy. Find Chats in the menu, or tap Message next to any friend.",
        cta: { label: 'MESSAGE A FRIEND', route: { name: 'friends' } },
        image: friendChatImage,
    },
    {
        id: '2026-12-13T20:00Z',
        level: 'quiet',
        tag: 'FIXED',
        title: 'Get back into your game faster',
        body: "When your phone wakes up or your connection comes back, you rejoin your table within a few seconds instead of waiting on a frozen game.",
    },
    {
        id: '2026-12-13T19:00Z',
        level: 'quiet',
        tag: 'NEW',
        title: 'Follow the Mercy Cup race live',
        body: 'The cup leaderboard now shows the race as it happens: who just got into the top 50, who took the lead and when the bar went up. Tap a player to see their profile.',
        cta: { label: 'SEE THE RACE', route: { name: 'leaderboard', tab: 'cup' } },
    },
    {
        // Same day as the seats entry: a full timestamp sorts after the plain date.
        id: '2026-12-13T18:00Z',
        level: 'quiet',
        tag: 'NEW',
        title: 'Count down to the Mercy Cup',
        body: 'The lobby now counts down to the cup, to the close of the race and to each knockout round. Tap the card to see how it works and what you can win.',
        cta: { label: 'SEE THE CUP', cupAnnouncement: true },
    },
    {
        id: '2026-12-13',
        level: 'loud',
        tag: 'NEW',
        title: "See who's next and who your cards hit",
        body: 'You can now see where you sit and who plays after you, with an arrow on whoever goes next. Lift or hover a +2 or a Skip to see who it lands on before you play it, and tap any player to see their level or add them as a friend.',
        cta: { label: 'TAKE A SEAT', takeSeat: true },
    },
    {
        id: '2026-12-07',
        level: 'quiet',
        tag: 'NEW',
        title: 'Play the Mercy Cup, free every week',
        body: 'The first cup starts Mon 14 Dec. Every game you finish from Monday to Friday earns cup points, and the top 50 play a live knockout on the weekend for medals and 2x points.',
        cta: { label: 'SEE HOW IT WORKS', cupAnnouncement: true },
    },
    {
        id: '2026-12-06',
        level: 'quiet',
        tag: 'NEW',
        title: 'Get cup invites and news in your inbox',
        body: 'Tap the envelope at the top of the lobby. Cup invites, results and news from Open Mercy show up there.',
    },
    {
        id: '2026-12-01',
        level: 'loud',
        tag: 'NEW',
        title: "Dare a friend with today's deal",
        body: "After today's deal, dare a friend to beat your moves with the same cards. After a loss, you can replay the deal for practice without changing your score.",
    },
    {
        id: '2026-11-25',
        level: 'loud',
        tag: 'NEW',
        title: 'Add your X and Instagram to your profile',
        body: "Profiles have a new look. Add your X and Instagram so other players can find you, see your record against anyone you've shared a table with, and look back through every game you've played.",
        cta: { label: 'OPEN YOUR PROFILE', ownProfile: true },
    },
    {
        id: '2026-11-20',
        level: 'quiet',
        tag: 'NEW',
        title: 'Wait for friends at the 3D table',
        body: "When you make a room for friends, you now wait at the 3D table, like in public games. Drag your card around and tap a friend's card to flick it. When the host taps START, everyone sees the same countdown.",
    },
    {
        // Same day as the email switch: a full timestamp sorts after the plain date.
        id: '2026-11-17T12:00Z',
        level: 'loud',
        tag: 'NEW',
        title: 'Get Open Mercy on your iPhone',
        body: "Open Mercy is now on the App Store, free. Get it on your iPhone, and if you like it, leave a quick rating. Each one helps more players find the game.",
        cta: { label: 'GET THE IPHONE APP', href: 'https://apps.apple.com/app/open-mercy-online-card-game/id6834576193' },
    },
    {
        id: '2026-11-17',
        level: 'quiet',
        tag: 'NEW',
        title: 'Sign in with email instead of Google',
        body: "Signed up with Google or Apple? Open Account from the menu and pick Switch to email (on a computer, it's under Sign-in), then add an email and password. Google or Apple stays linked, so it still signs you in too.",
    },
    {
        id: '2026-11-14T18:00Z',
        level: 'loud',
        tag: 'NEW',
        title: 'See every badge as a 3D medal',
        body: "Your badges are real medals now. Spin yours, see what's carved into it, and line up everything you've earned on your shelf, with the day you got each one.",
        image: badgesImage,
        cta: { label: 'SEE YOUR BADGES', route: { name: 'badges' } },
    },
    {
        id: '2026-11-14T12:00Z',
        level: 'quiet',
        tag: 'NEW',
        title: 'Report or block a player at the table',
        body: "Tap a player's seat in a multiplayer game to report them. They are muted for you at once, and you can block them too.",
    },
    {
        id: '2026-11-14',
        level: 'quiet',
        tag: 'NEW',
        title: 'Delete your account from the menu',
        body: 'Open the menu and tap Delete account. It removes your profile, stats, friends and photo for good.',
    },
    {
        id: '2026-11-13',
        level: 'loud',
        tag: 'NEW',
        title: 'Join Open Mercy on Discord',
        body: 'We opened a Discord for players. Find people for a game, call a rematch, and tell us what to fix or add next.',
        cta: { label: 'JOIN THE DISCORD', href: 'https://discord.gg/4hwKGhJak9', brand: 'discord' },
    },
    {
        // A second entry on the same day: a full timestamp still parses as a
        // date and sorts after the plain 2026-11-11 above it.
        id: '2026-11-11T12:00Z',
        level: 'loud',
        tag: 'NEW',
        title: 'Change the email on your account',
        body: "Signed up with email? Open the menu at the top right and tap Change email. We send a link to your old and new address; click both and you're moved.",
    },
    {
        id: '2026-11-11',
        level: 'loud',
        tag: 'FIXED',
        title: 'Every bot win now gives you points',
        body: "Some wins against bots gave 0 points by mistake. It's fixed, and your old wins were added back too.",
        cta: { label: 'SEE YOUR RANK', route: { name: 'leaderboard', tab: 'alltime' } },
        stat: 'alltime_rank',
    },
    {
        id: '2026-11-09',
        level: 'loud',
        tag: 'NEW',
        title: 'Shield your streak and get a daily reminder',
        body: 'Miss a day and your free weekly shield keeps a streak of 2 or more days alive. You can also get one reminder a day at the hour you usually play: tap the gear in any game to turn it on.',
    },
    {
        id: '2026-11-07',
        level: 'loud',
        tag: 'NEW',
        title: 'Take a seat at the public table',
        body: 'A new 3D table where you play people from anywhere, no room code needed. Sit down, and the game deals itself once all seven seats are filled.',
        image: publicTableImage,
        cta: { label: 'TAKE A SEAT', takeSeat: true },
    },
    {
        id: '2026-11-05',
        level: 'loud',
        tag: 'NEW',
        title: 'Play your turn within 2 minutes',
        body: 'So a game never gets stuck waiting on someone who stopped playing, every multiplayer turn now has 2 minutes, with a warning when 30 seconds are left. If time runs out we play a card for you, and if you miss 3 turns in a row you\'re out of that game.',
    },
    {
        id: '2026-11-02',
        level: 'loud',
        tag: 'NEW',
        title: 'Add a profile photo',
        body: 'Your photo now sits in every seat, with your rank badge on its corner. Open the menu under your name and pick Profile photo. Guests claim their account first.',
    },
    {
        id: '2026-10-29',
        level: 'loud',
        tag: 'FIXED',
        title: 'Talk while you play again',
        body: "Voice chat in multiplayer rooms stopped working at the end of September. It's fixed: in any room, tap the mic and talk to everyone at the table.",
    },
    {
        id: '2026-10-19',
        level: 'loud',
        tag: 'NEW',
        title: 'Star Open Mercy on GitHub',
        body: "Open Mercy is free, with no download, and one person builds it. A star on GitHub costs you one tap and helps more players find the game, which is what keeps it running and free for everyone.",
        cta: { label: 'STAR ON GITHUB', href: 'https://github.com/alii13/open-mercy' },
    },
    {
        id: '2026-10-14',
        level: 'loud',
        tag: 'NEW',
        title: 'Change your name from your profile',
        body: "Don't like your name? Open your profile and tap the pencil next to it. Type a new one, save, and it shows everywhere: the table, the leaderboard and your friends list.",
        cta: { label: 'EDIT MY NAME', ownProfile: true },
    },
    {
        id: '2026-10-13',
        level: 'loud',
        tag: 'NEW',
        title: 'Join Open Mercy on Telegram',
        body: "We now have a Telegram channel. New ranks, rule changes and events land there first. Join to hear about them before anyone else.",
        cta: { label: 'JOIN ON TELEGRAM', href: 'https://t.me/openmercy' },
    },
    {
        id: '2026-10-12T22:00Z',
        level: 'quiet',
        tag: 'IMPROVED',
        title: 'Face tougher bots and a harder daily',
        body: "All 8 bots now play smarter, and so does the bot in the daily challenge. Expect to win about 30 to 35% fewer games against them. Beating the Terminator means something now.",
    },
    {
        id: '2026-10-12T21:00Z',
        level: 'loud',
        tag: 'NEW',
        title: 'Climb 10 new ranks above No Mercy King',
        body: "No Mercy King isn't the top anymore. There are 10 new ranks above it, from Tyrant to God of No Mercy. Already a King? Check your badge - you may have moved up.",
        cta: { label: 'SEE THE RANKS', route: { name: 'badges' } },
    },
    {
        id: '2026-10-12T20:00Z',
        level: 'quiet',
        tag: 'NEW',
        title: 'Ping a friend who is offline',
        body: 'Tap Ping on an offline friend and they see you want to play when they next open the game, any time that day. An invite that arrives during a game now shows in a small chip instead of disappearing.',
    },
    {
        id: '2026-10-12T19:00Z',
        level: 'quiet',
        tag: 'IMPROVED',
        title: 'See how your invites went',
        body: 'Your waiting room now shows which friends are still deciding, which ones did not join, and whose invite ran out, with Invite again once it is allowed.',
    },
    {
        // A second entry on the same day: a full UTC timestamp keeps the id a
        // valid, sortable date that the page still formats as Oct 12.
        id: '2026-10-12T18:00Z',
        level: 'quiet',
        tag: 'IMPROVED',
        title: 'Add the people you just played',
        body: 'Your Friends page now lists who you played lately, with your head-to-head. Share your friend link on WhatsApp, and anyone who opens it can add you straight from your profile.',
    },
    {
        id: '2026-10-12',
        level: 'loud',
        tag: 'NEW',
        title: 'Friend requests reach you live',
        body: 'A request now pops up as it arrives, with ACCEPT right on it, and you hear the moment someone accepts yours. Your Friends page shows who is online and the requests still waiting.',
        bodySignedOut: 'Friend requests now pop up live, with ACCEPT right on them, and senders hear the moment they are accepted.',
    },
    {
        id: '2026-08-29',
        level: 'loud',
        tag: 'NEW',
        title: 'Your stats page is now your dossier',
        body: 'Your badge leads the page, with the full ten-tier ladder beside it and the date you took every tier you hold. Your rank, your personal bests, and your last ten games sit next to it.',
        bodySignedOut: 'Every player has a dossier: the badge they hold, the date they earned each tier, their rank, and their personal bests.',
        cta: { label: 'HOW BADGES WORK', route: { name: 'badges' } },
    },
    {
        id: '2026-08-28',
        level: 'loud',
        tag: 'NEW',
        title: 'All-time leaderboard is live',
        body: 'Every game you have ever played now counts toward one permanent rank, built on the same points that drive your badge. Filter the board by country, and see the players directly above you.',
        bodySignedOut: 'The all-time board ranks every game a player has ever finished, not just this week. Filter it by country.',
        cta: { label: 'SEE YOUR RANK', route: { name: 'leaderboard', tab: 'alltime' } },
        ctaSignedOut: 'SEE THE BOARD',
        stat: 'alltime_rank',
    },
    {
        id: '2026-08-21',
        level: 'quiet',
        tag: 'IMPROVED',
        title: "Discard-all applies the top card's effect",
        body: 'Dumping a whole hand of one colour fires the last card you drop, so a discard-all can skip, reverse, or stack a draw. Calling MERCY! late now costs you a penalty.',
    },
    {
        id: '2026-08-14',
        level: 'quiet',
        tag: 'FIXED',
        title: 'Leaving a solo game actually leaves it',
        body: 'The exit button in the top bar works from every screen, and the rules modal no longer traps you behind it.',
    },
    {
        id: '2026-08-06',
        level: 'quiet',
        tag: 'IMPROVED',
        title: 'Renaming and invites in the lobby',
        body: 'Renaming a seat tells you when a name is taken and offers ones you can actually have. The invite link copies in one tap.',
    },
]
