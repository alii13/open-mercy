import { siteOrigin } from './siteOrigin'
import { routePath } from './routes'

/** The full link to a player's table, to send. */
export const tableUrl = (slug: string) => `${siteOrigin()}${routePath({ name: 'table', slug })}`
