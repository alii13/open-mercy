/**
 * Server-side OG tags for a player's table link, so a chat shows whose table
 * it is. The words must stay true for as long as the link does: WhatsApp keeps
 * the first preview it fetched. Any failure falls back to the untouched shell.
 */

async function hostOf(env, slug) {
    const url = env.VITE_SUPABASE_URL
    const key = env.VITE_SUPABASE_ANON_KEY
    if (!url || !key) return null
    const res = await fetch(`${url}/rest/v1/rpc/table_host`, {
        method: 'POST',
        headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ p_slug: slug }),
    })
    const name = res.ok ? await res.json() : null
    return typeof name === 'string' && name ? name : null
}

export async function onRequestGet(context) {
    const { request, env, params } = context
    // The SPA fallback serves index.html for this path.
    const shell = await env.ASSETS.fetch(request)

    const slug = String(params.slug || '').toLowerCase()
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) return shell

    let host = null
    try {
        host = await hostOf(env, slug)
    } catch {
        return shell
    }
    if (!host) return shell

    const title = `${host} saved you a seat`
    const description = 'Tap to sit down. Free, no sign-up.'
    const image = 'https://open-mercy.com/og-table.jpg'
    const pageUrl = `https://open-mercy.com/t/${slug}`

    const setContent = (value) => ({
        element(el) { el.setAttribute('content', value) },
    })

    return new HTMLRewriter()
        .on('title', { element(el) { el.setInnerContent(title) } })
        // One page per player is nothing to search for.
        .on('head', { element(el) { el.append('<meta name="robots" content="noindex">', { html: true }) } })
        .on('meta[property="og:title"]', setContent(title))
        .on('meta[property="og:description"]', setContent(description))
        .on('meta[property="og:image"]', setContent(image))
        .on('meta[property="og:url"]', setContent(pageUrl))
        .on('meta[name="twitter:title"]', setContent(title))
        .on('meta[name="twitter:description"]', setContent(description))
        .on('meta[name="twitter:image"]', setContent(image))
        .on('meta[name="twitter:url"]', setContent(pageUrl))
        .transform(shell)
}
