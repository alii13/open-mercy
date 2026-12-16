import { describe, expect, it } from 'vitest'
import chatSql from '../../../../supabase/friend-chat.sql?raw'

const body = chatSql.replace(/--.*$/gm, '')
const fn = (name: string) => body.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`))?.[0] ?? ''

describe('the friend chat SQL', () => {
    it('sends straight only where the reader allows it, with a length cap and rate limits', () => {
        const send = fn('send_chat_message')
        expect(send).toMatch(/is_open := chat_is_open\(me, p_to\)/)
        // Someone new: claimed accounts only, one message, 20 people a day.
        expect(send).toMatch(/not is_claimed\(me\)[\s\S]*'register_first'/)
        expect(send).toMatch(/asked_at > now\(\) - interval '24 hours'\) >= 20/)
        expect(send).toMatch(/char_length\(clean\) > 4000/)
        expect(send).toMatch(/interval '1 minute'/)
        expect(send).toMatch(/>= 30/)
    })

    it('never stores a retried message twice', () => {
        expect(body).toMatch(/unique \(sender_id, client_id\)/)
        expect(fn('send_chat_message')).toMatch(/on conflict \(sender_id, client_id\) do nothing/)
    })

    it('hides and deletes messages older than 7 days', () => {
        for (const name of ['my_conversations', 'chat_history', 'chat_unread_total']) {
            expect(fn(name)).toMatch(/created_at > now\(\) - interval '7 days'/)
        }
        expect(fn('send_chat_message')).toMatch(/delete from chat_messages[\s\S]*interval '7 days'/)
    })

    it('keeps the table closed: every read and write goes through the functions', () => {
        expect(body).toMatch(/alter table chat_messages enable row level security/)
        expect(body).not.toMatch(/create policy [^;]* on (public\.)?chat_(messages|devices|requests)/)
        expect(body).toMatch(/alter table chat_requests enable row level security/)
        expect(body).toMatch(/alter table chat_devices enable row level security/)
        for (const name of ['send_chat_message', 'my_chats', 'chat_history', 'mark_chat_read', 'chat_unread_total', 'register_chat_device', 'chat_device_keys', 'my_conversations', 'accept_chat_request', 'delete_chat_request']) {
            expect(body).toMatch(new RegExp(`revoke execute on function public\\.${name}\\([^)]*\\) from public, anon;`))
        }
    })

    it('pushes each message only to its reader, on a channel nobody else can send on', () => {
        expect(body).toMatch(/realtime\.send\([\s\S]*'chat:' \|\| new\.recipient_id/)
        expect(body).toMatch(/realtime\.topic\(\) = 'chat:' \|\| auth\.uid\(\)::text/)
        expect(body).toMatch(/can_use_dm_topic\(realtime\.topic\(\)\)/)
    })

    it('stores only sealed words: a text needs its ciphertext, nonce and wrapped keys', () => {
        const send = fn('send_chat_message')
        expect(send).toMatch(/p_iv !~ '\^\[A-Za-z0-9\+\/\]\{16\}\$'/)
        expect(send).toMatch(/from jsonb_each\(p_keys\)/)
        expect(send).toMatch(/jsonb_typeof\(p_keys\) <> 'object'/)
        expect(send).toMatch(/clean !~ '\^\[A-Za-z0-9\+\/\]\+=\{0,2\}\$'/)
        expect(send).not.toMatch(/btrim/)
    })

    it('shares device keys only with people who may write to you, and never across a block', () => {
        const keys = fn('chat_device_keys')
        expect(keys).toMatch(/p_user = auth\.uid\(\)/)
        expect(keys).toMatch(/chat_is_open\(auth\.uid\(\), p_user\)/)
        expect(keys).toMatch(/is_claimed\(auth\.uid\(\)\) and not is_blocked_pair\(auth\.uid\(\), p_user\)/)
        expect(keys).toMatch(/from chat_messages m/)
        expect(fn('register_chat_device')).toMatch(/limit 5/)
        // A raw P-256 key is 65 bytes: 87 base64 characters and one '='.
        expect(fn('register_chat_device')).toMatch(/\{87\}=\$/)
    })

    it('lets a player join an online channel: Realtime needs broadcast read to join', () => {
        expect(body).toMatch(/create policy "chat: online, watch"[\s\S]*?extension in \('broadcast', 'presence'\)\);/)
    })
})
