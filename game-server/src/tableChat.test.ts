import { describe, expect, it } from 'vitest'
import { chatFrame, type RecentChat } from './tableChat'

const ids = () => { let n = 0; return () => `m${++n}` }

describe('chatFrame', () => {
    it('relays cleaned text with a fresh id', () => {
        const recent: RecentChat[] = []
        expect(chatFrame({ text: '  who is on 1 card? ' }, 'u1', recent, ids())).toEqual({ t: 'chat', id: 'm1', userId: 'u1', text: 'who is on 1 card?' })
        expect(recent).toHaveLength(1)
    })

    it('relays a quick phrase by its canonical id', () => {
        expect(chatFrame({ phraseId: 'gg' }, 'u1', [], ids())).toEqual({ t: 'chat', id: 'm1', userId: 'u1', phraseId: 'gg' })
    })

    it('refuses a message with neither valid text nor a known phrase', () => {
        expect(chatFrame({ phraseId: 'nope' }, 'u1', [], ids())).toBeNull()
        expect(chatFrame({ text: '   ' }, 'u1', [], ids())).toBeNull()
    })

    it('quotes the message being answered from the table history', () => {
        const recent: RecentChat[] = []
        const next = ids()
        chatFrame({ text: 'that +4 was personal' }, 'sofia', recent, next)
        expect(chatFrame({ text: 'you wish', replyTo: 'm1' }, 'me', recent, next)).toEqual({
            t: 'chat', id: 'm2', userId: 'me', text: 'you wish',
            reply: { id: 'm1', userId: 'sofia', text: 'that +4 was personal' },
        })
    })

    it('sends a reply to an unknown message as a plain message', () => {
        expect(chatFrame({ text: 'hm', replyTo: 'gone' }, 'me', [], ids())).toEqual({ t: 'chat', id: 'm1', userId: 'me', text: 'hm' })
    })

    it('keeps only the last 50 messages to quote from', () => {
        const recent: RecentChat[] = []
        const next = ids()
        for (let i = 0; i < 60; i++) chatFrame({ text: `n${i}` }, 'u', recent, next)
        expect(recent).toHaveLength(50)
        expect(recent[0]!.id).toBe('m11')
    })
})
