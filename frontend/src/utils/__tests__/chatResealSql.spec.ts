import { describe, expect, it } from 'vitest'
import resealSql from '../../../../supabase/chat-reseal.sql?raw'

const body = resealSql.replace(/--.*$/gm, '')
const fn = (name: string) => body.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`))?.[0] ?? ''

describe('the chat key recovery SQL', () => {
    it('lists only the caller\'s own recent messages that miss one of their devices', () => {
        const list = fn('chat_messages_to_reseal')
        expect(list).toMatch(/m\.sender_id = auth\.uid\(\)/)
        expect(list).toMatch(/m\.recipient_id = auth\.uid\(\) and not m\.hidden/)
        expect(list).toMatch(/created_at > now\(\) - interval '7 days'/)
        expect(list).toMatch(/not \(x\.keys \?& mine\.ids\)/)
    })

    it('stores copies only for the caller\'s devices, made by another of them, and never replaces one', () => {
        const add = fn('add_chat_message_keys')
        expect(add).toMatch(/e\.key = any\(mine\)/)
        expect(add).toMatch(/split_part\(e\.value #>> '\{\}', '\.', 3\) = any\(mine\)/)
        expect(add).toMatch(/split_part\(e\.value #>> '\{\}', '\.', 3\) <> e\.key/)
        expect(add).toMatch(/m\.sender_id = me or m\.recipient_id = me/)
        expect(add).toMatch(/not cur \? e\.key/)
        expect(add).toMatch(/cur \? split_part\(e\.value #>> '\{\}', '\.', 3\)/)
        expect(add).toMatch(/> 64/)
    })

    it('refuses a copy for a device id that another player registered', () => {
        expect(fn('add_chat_message_keys')).toMatch(/not exists \(select 1 from chat_devices d where d\.device_id::text = e\.key and d\.user_id <> me\)/)
    })

    it('opens neither function to signed-out visitors', () => {
        for (const name of ['chat_messages_to_reseal', 'add_chat_message_keys']) {
            expect(body).toMatch(new RegExp(`revoke execute on function public\\.${name}\\([^)]*\\) from public, anon;`))
        }
    })
})
