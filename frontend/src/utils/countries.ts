import { countryName } from './countryName'

/**
 * Every country a player can pick: ISO 3166-1 alpha-2, plus XK (Kosovo),
 * which the CDN reports. change_country (supabase/country-lock.sql) accepts
 * exactly this list, and countries.spec.ts fails when the two differ.
 */
export const COUNTRY_CODES = [
    'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
    'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ',
    'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ',
    'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ',
    'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET',
    'FI', 'FJ', 'FK', 'FM', 'FO', 'FR',
    'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY',
    'HK', 'HM', 'HN', 'HR', 'HT', 'HU',
    'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT',
    'JE', 'JM', 'JO', 'JP',
    'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ',
    'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY',
    'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ',
    'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ',
    'OM',
    'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY',
    'QA',
    'RE', 'RO', 'RS', 'RU', 'RW',
    'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ',
    'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ',
    'UA', 'UG', 'UM', 'US', 'UY', 'UZ',
    'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU',
    'WF', 'WS',
    'XK',
    'YE', 'YT',
    'ZA', 'ZM', 'ZW',
] as const

export interface Country {
    code: string
    name: string
}

/** Names players type that the official name does not contain. */
const ALSO_CALLED: Record<string, string[]> = {
    AE: ['uae'],
    CI: ['ivory coast'],
    CZ: ['czech republic'],
    GB: ['uk', 'great britain', 'england', 'scotland', 'wales'],
    NL: ['holland'],
    TR: ['turkey'],
    US: ['usa', 'america'],
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

let named: (Country & { terms: string[] })[] | null = null

/** How well a country matches: 0 exact, 1 starts with it, 2 contains it, 3 not at all. */
function distance(terms: string[], q: string): number {
    if (terms.includes(q)) return 0
    if (terms.some(t => t.startsWith(q))) return 1
    return terms.some(t => t.includes(q)) ? 2 : 3
}

/** Countries matching `query`, closest first. All of them, by name, when it is empty. */
export function searchCountries(query: string): Country[] {
    named ??= COUNTRY_CODES
        .map(code => ({ code, name: countryName(code), terms: [plain(countryName(code)), ...(ALSO_CALLED[code] ?? [])] }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    const q = plain(query)
    return named
        .map(c => ({ c, d: distance(c.terms, q) }))
        .filter(({ d }) => d < 3)
        .sort((a, b) => a.d - b.d)
        .map(({ c }) => c)
}
