import guideHtml from './landingGuide.html?raw'

export const WEB_GUIDE_HTML = guideHtml

// App review is strict about another company's game name, so the store apps get a plain heading.
// The rest of the app's copy hides `.guide-web` elements with CSS (LandingGuide.vue).
export const APP_GUIDE_HTML = guideHtml.replace(
  /<h2 id="guide-heading"[^]*?<\/h2>/,
  '<h2 id="guide-heading" class="guide-heading">WHAT IS <span class="accent-yellow">OPEN MERCY?</span></h2>',
)
