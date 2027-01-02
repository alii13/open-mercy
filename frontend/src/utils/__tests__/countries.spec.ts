import { describe, expect, it } from 'vitest'
import lock from '../../../../supabase/country-lock.sql?raw'
import { COUNTRY_CODES, searchCountries } from '../countries'
import { countryName } from '../countryName'

describe('the country list', () => {
    it('names every code, so the picker never shows a bare code', () => {
        expect(COUNTRY_CODES.filter(c => countryName(c) === c)).toEqual([])
    })

    it('is the list change_country accepts', () => {
        const sql = lock.match(/p_country = any \(array\[([^\]]+)\]\)/)?.[1] ?? ''
        expect(sql.match(/[A-Z]{2}/g)).toEqual([...COUNTRY_CODES])
    })
})

describe('searchCountries', () => {
    const codes = (q: string) => searchCountries(q).map(c => c.code)

    it('lists every country by name when nothing is typed', () => {
        const all = searchCountries('')
        expect(all).toHaveLength(COUNTRY_CODES.length)
        expect(all[0]?.name).toBe('Afghanistan')
    })

    it('puts names that start with the query first', () => {
        expect(codes('in')[0]).toBe('IN')
        expect(codes('in')).toContain('AR')
    })

    it.each([
        ['uk', 'GB'], ['England', 'GB'], ['usa', 'US'], ['UAE', 'AE'], ['turkey', 'TR'],
        ['ivory coast', 'CI'], ['czech republic', 'CZ'], ['holland', 'NL'],
    ])('finds a country by the name people type: %s', (typed, code) => {
        expect(codes(typed)[0]).toBe(code)
    })

    it('ignores accents', () => {
        expect(codes('reunion')).toEqual(['RE'])
    })

    it('finds nothing for a word no country has', () => {
        expect(codes('narnia')).toEqual([])
    })
})
