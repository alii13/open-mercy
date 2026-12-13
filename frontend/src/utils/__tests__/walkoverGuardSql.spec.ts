import { describe, expect, it } from 'vitest'
import alltimeTotals from '../../../../supabase/alltime-score-totals.sql?raw'
import badges from '../../../../supabase/badges.sql?raw'
import badgeHolders from '../../../../supabase/badge-holders.sql?raw'
import badgeDates from '../../../../supabase/badge-dates.sql?raw'
import dossier from '../../../../supabase/profile-dossier.sql?raw'
import prestige from '../../../../supabase/badges-prestige.sql?raw'
import pages from '../../../../supabase/profile-pages.sql?raw'
import announcements from '../../../../supabase/announcements.sql?raw'
import profileGames from '../../../../supabase/profile-games.sql?raw'
import cupTimeline from '../../../../supabase/mercy-cup-timeline.sql?raw'

// The walkover guard exists because a multiplayer game everyone left records a
// near-zero card count. A bot never leaves, so every copy of the guard has to
// let bot games through, or a quick win against a bot scores nothing.
const files = {
    'alltime-score-totals.sql': alltimeTotals,
    'badges.sql': badges,
    'badge-holders.sql': badgeHolders,
    'badge-dates.sql': badgeDates,
    'profile-dossier.sql': dossier,
    'badges-prestige.sql': prestige,
    'profile-pages.sql': pages,
    'announcements.sql': announcements,
    'profile-games.sql': profileGames,
    'mercy-cup-timeline.sql': cupTimeline,
}

describe('the SQL walkover guard', () => {
    it.each(Object.entries(files))('lets every bot game count in %s', (_, sql) => {
        const guards = sql.match(/cards_played_total >= 5/g) ?? []
        const botAware = sql.match(/\((\w+\.)?is_bot_game or \1cards_played_total >= 5\)/g) ?? []
        expect(guards.length).toBeGreaterThan(0)
        expect(botAware.length).toBe(guards.length)
    })
})
