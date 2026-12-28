import { describe, expect, it } from 'vitest'
import { decryptMessage, encryptMessage, exportPublicKey, newDeviceKeys, resealMessage, resealedBy } from '../chatCrypto'

async function device(id: string) {
    const keys = await newDeviceKeys()
    return { id, keys, pub: await exportPublicKey(keys.publicKey) }
}

describe('end-to-end encrypted chat', () => {
    it('lets every addressed device read the message, and the server sees only scrambled text', async () => {
        const myPhone = await device('d-me-phone')
        const myLaptop = await device('d-me-laptop')
        const riya = await device('d-riya')
        const sealed = await encryptMessage('rematch? public table', myPhone.id, myPhone.keys.privateKey, [myPhone, myLaptop, riya].map(d => ({ device_id: d.id, public_key: d.pub })))

        expect(sealed.body).not.toContain('rematch')
        expect(Object.keys(sealed.keys).sort()).toEqual(['d-me-laptop', 'd-me-phone', 'd-riya'])

        for (const reader of [riya, myLaptop, myPhone]) {
            expect(await decryptMessage(sealed, reader.id, reader.keys.privateKey, { device_id: myPhone.id, public_key: myPhone.pub })).toBe('rematch? public table')
        }
    })

    it('cannot be read on a device it was not addressed to, or with the wrong sender key', async () => {
        const me = await device('d-me')
        const riya = await device('d-riya')
        const stranger = await device('d-stranger')
        const sealed = await encryptMessage('just us', me.id, me.keys.privateKey, [{ device_id: riya.id, public_key: riya.pub }])

        expect(await decryptMessage(sealed, stranger.id, stranger.keys.privateKey, { device_id: me.id, public_key: me.pub })).toBeNull()
        expect(await decryptMessage(sealed, riya.id, riya.keys.privateKey, { device_id: stranger.id, public_key: stranger.pub })).toBeNull()
    })

    it('keeps the private key inside the browser', async () => {
        const { privateKey } = await newDeviceKeys()
        expect(privateKey.extractable).toBe(false)
    })

    it('uses a fresh key and nonce for every message', async () => {
        const me = await device('d-me')
        const target = [{ device_id: me.id, public_key: me.pub }]
        const a = await encryptMessage('same words', me.id, me.keys.privateKey, target)
        const b = await encryptMessage('same words', me.id, me.keys.privateKey, target)
        expect(a.body).not.toBe(b.body)
        expect(a.iv).not.toBe(b.iv)
    })

    it('refuses my own message handed back to me as if a friend sent it', async () => {
        const me = await device('me')
        const riya = await device('riya')
        const sealed = await encryptMessage('my words', me.id, me.keys.privateKey, [{ device_id: riya.id, public_key: riya.pub }])
        // The server re-addresses Riya's copy to me and labels it as from Riya.
        const reflected = { ...sealed, keys: { [me.id]: sealed.keys[riya.id]! } }
        expect(await decryptMessage(reflected, me.id, me.keys.privateKey, { device_id: riya.id, public_key: riya.pub })).toBeNull()
    })

    it('still reaches every good device when one of them has a broken key', async () => {
        const me = await device('me')
        const riya = await device('riya')
        const broken = { device_id: 'riya-old', public_key: 'B' + 'A'.repeat(86) + '=' }
        const sealed = await encryptMessage('hi', me.id, me.keys.privateKey, [broken, { device_id: riya.id, public_key: riya.pub }])
        expect(Object.keys(sealed.keys)).toEqual([riya.id])
        expect(await decryptMessage(sealed, riya.id, riya.keys.privateKey, { device_id: me.id, public_key: me.pub })).toBe('hi')
    })

    describe('when a browser loses its key', () => {
        // Riya wrote to my phone and my old laptop. The laptop's browser then
        // deleted its key and made a new one, which Riya never sealed for.
        async function lostLaptop() {
            const riya = await device('d-riya')
            const phone = await device('d-me-phone')
            const newLaptop = await device('d-me-laptop-2')
            const sealed = await encryptMessage('see you at 9', riya.id, riya.keys.privateKey, [{ device_id: phone.id, public_key: phone.pub }])
            const origin = { senderId: 'u-riya', fromDevice: riya.id }
            const extra = await resealMessage(sealed, phone.id, phone.keys.privateKey, { device_id: riya.id, public_key: riya.pub }, origin, [{ device_id: newLaptop.id, public_key: newLaptop.pub }])
            return { riya, phone, newLaptop, sealed, origin, copy: { ...sealed, keys: { ...sealed.keys, ...extra } } }
        }

        it('lets my other device seal the message again for the new key', async () => {
            const { phone, newLaptop, copy, origin } = await lostLaptop()
            expect(resealedBy(copy, newLaptop.id)).toBe(phone.id)
            expect(await decryptMessage(copy, newLaptop.id, newLaptop.keys.privateKey, { device_id: phone.id, public_key: phone.pub }, origin)).toBe('see you at 9')
        })

        it('refuses the new copy under another sender, on another message, or from a device that did not make it', async () => {
            const { riya, phone, newLaptop, copy, origin } = await lostLaptop()
            const wrapper = { device_id: phone.id, public_key: phone.pub }
            expect(await decryptMessage(copy, newLaptop.id, newLaptop.keys.privateKey, wrapper, { ...origin, senderId: 'u-kabir' })).toBeNull()
            const other = await encryptMessage('different words', riya.id, riya.keys.privateKey, [{ device_id: phone.id, public_key: phone.pub }])
            expect(await decryptMessage({ ...other, keys: { [newLaptop.id]: copy.keys[newLaptop.id]! } }, newLaptop.id, newLaptop.keys.privateKey, wrapper, origin)).toBeNull()
            expect(await decryptMessage(copy, newLaptop.id, newLaptop.keys.privateKey, { device_id: riya.id, public_key: riya.pub }, origin)).toBeNull()
        })

        it('seals nothing again from a device that cannot open the message', async () => {
            const { riya, newLaptop, sealed, origin } = await lostLaptop()
            const stranger = await device('d-stranger')
            expect(await resealMessage(sealed, stranger.id, stranger.keys.privateKey, { device_id: riya.id, public_key: riya.pub }, origin, [{ device_id: newLaptop.id, public_key: newLaptop.pub }])).toEqual({})
        })
    })
})
