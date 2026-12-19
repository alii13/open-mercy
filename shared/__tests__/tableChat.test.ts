import { describe, expect, it } from 'vitest'
import { TABLE_CHAT_MAX, cleanChatText } from '../tableChat'

describe('cleanChatText', () => {
    it('trims and folds line breaks and runs of spaces into one space', () => {
        expect(cleanChatText('  gg\n\n  wp \t all ')).toBe('gg wp all')
    })

    it('drops control and invisible formatting characters', () => {
        expect(cleanChatText('hi\u0000 there‮')).toBe('hi there')
    })

    it('refuses anything that is not text or is empty after cleaning', () => {
        expect(cleanChatText(42)).toBeNull()
        expect(cleanChatText(undefined)).toBeNull()
        expect(cleanChatText(' \n ')).toBeNull()
    })

    it('cuts at the limit counting an emoji as one character', () => {
        const long = '😂'.repeat(TABLE_CHAT_MAX + 5)
        const out = cleanChatText(long)!
        expect(Array.from(out)).toHaveLength(TABLE_CHAT_MAX)
    })
})

describe('cleanChatText and emoji', () => {
    it('keeps the joiner inside a family emoji', () => {
        expect(cleanChatText('gg 👨‍👩‍👧')).toBe('gg 👨‍👩‍👧')
    })
})
