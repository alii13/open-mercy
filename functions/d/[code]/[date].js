/**
 * Server-side OG tags for dare links. Link-preview bots don't run JavaScript,
 * so /d/<code>/<date> rewrites the app shell's title and description with the
 * sender's score before it leaves the edge; the image stays the site's own.
 * Any failure (bad link, SQL not installed, fetch error) falls back to the
 * untouched shell, the same as the profile links in functions/p/[code].js.
 */

async function fetchDare(env, code, date) {
    const url = env.VITE_SUPABASE_URL
    const key = env.VITE_SUPABASE_ANON_KEY
    if (!url || !key) return null
    const res = await fetch(`${url}/rest/v1/rpc/daily_dare`, {
        method: 'POST',
        headers: {
            apikey: key,
            authorization: `Bearer ${key}`,
            'content-type': 'application/json',
        },
        body: JSON.stringify({ p_share_code: code, p_date: date }),
    })
    if (!res.ok) return null
    const rows = await res.json()
    return Array.isArray(rows) && rows.length ? rows[0] : null
}

// The same lines the dare sheet shows (src/components/DareSheet.vue); Pages
// Functions can't import from the Vite bundle.
function previewText(name, result, moves) {
    if (result === 'won') {
        return {
            title: `${name} dares you: ${moves} moves`,
            description: `${name} cleared today's deal in ${moves} moves. You get the same cards. Clear it in fewer to win.`,
        }
    }
    if (result === 'eliminated') {
        return { title: `${name} dares you`, description: `Mercy knocked ${name} out of today's deal. You get the same cards. Clear it to win.` }
    }
    if (result === 'lost') {
        return { title: `${name} dares you`, description: `Terminator beat ${name} on today's deal. You get the same cards. Clear it to win.` }
    }
    return { title: `${name} dares you`, description: `You get the same cards ${name} got today. Play the deal, then send ${name} your score.` }
}

export async function onRequestGet(context) {
    const { request, env, params } = context
    // The SPA fallback serves index.html for this path.
    const shell = await env.ASSETS.fetch(request)

    const code = String(params.code || '')
    const date = String(params.date || '')
    if (!/^[A-Za-z0-9]{4,32}$/.test(code) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return shell

    let dare = null
    try {
        dare = await fetchDare(env, code, date)
    } catch {
        return shell
    }
    if (!dare) return shell

    const { title, description } = previewText(dare.username || 'Player', dare.result, dare.moves)
    const pageUrl = `https://open-mercy.com/d/${code}/${date}`

    const setContent = (value) => ({
        element(el) { el.setAttribute('content', value) },
    })

    return new HTMLRewriter()
        .on('title', { element(el) { el.setInnerContent(`${title} | Open Mercy`) } })
        .on('meta[property="og:title"]', setContent(title))
        .on('meta[property="og:description"]', setContent(description))
        .on('meta[property="og:url"]', setContent(pageUrl))
        .on('meta[name="twitter:title"]', setContent(title))
        .on('meta[name="twitter:description"]', setContent(description))
        .on('meta[name="twitter:url"]', setContent(pageUrl))
        .transform(shell)
}
