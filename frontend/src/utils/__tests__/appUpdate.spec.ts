import { describe, expect, it } from 'vitest'
import { updateNeed } from '../appUpdate'

describe('updateNeed, the store app against the App Store', () => {
    it('offers a newer store version, comparing numbers not text', () => {
        expect(updateNeed({ installed: '0.9.1', store: '0.10.0', minimum: null })).toEqual({ kind: 'available', version: '0.10.0' })
    })

    it('stays quiet when the app is current', () => {
        expect(updateNeed({ installed: '0.2.0', store: '0.2', minimum: '0.1.0' })).toBeNull()
    })

    it('requires the update once the app is below the minimum', () => {
        expect(updateNeed({ installed: '0.2.0', store: '0.3.0', minimum: '0.3.0' })).toEqual({ kind: 'required', version: '0.3.0' })
    })

    it('never blocks a player before the store has a version that meets the minimum', () => {
        expect(updateNeed({ installed: '0.2.0', store: '0.2.0', minimum: '0.3.0' })).toBeNull()
        expect(updateNeed({ installed: '0.2.0', store: null, minimum: '0.3.0' })).toBeNull()
    })

    it('does not offer a version the player already dismissed, but still requires one', () => {
        expect(updateNeed({ installed: '0.2.0', store: '0.3.0', minimum: null, dismissed: '0.3.0' })).toBeNull()
        expect(updateNeed({ installed: '0.2.0', store: '0.4.0', minimum: null, dismissed: '0.3.0' })?.kind).toBe('available')
        expect(updateNeed({ installed: '0.2.0', store: '0.3.0', minimum: '0.3.0', dismissed: '0.3.0' })?.kind).toBe('required')
    })
})
