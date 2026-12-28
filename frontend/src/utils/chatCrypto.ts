/**
 * End-to-end encryption for friend chat, on the browser's own Web Crypto.
 *
 * Each device holds an ECDH P-256 key pair. The private half is created
 * non-extractable, so script on the page can use it but never read it out,
 * and it never leaves the device. The public half is published so friends
 * can address the device.
 *
 * A message is sealed with a fresh AES-GCM key. That key is then wrapped once
 * per addressed device (the friend's devices and your own), each time with a
 * key both ends can derive: ECDH between the sender's private key and that
 * device's public key, stretched with HKDF. The server stores the sealed text
 * and the wrapped keys, and can open neither.
 */

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const
const INFO = new TextEncoder().encode('open-mercy-chat-v1')

export interface DeviceTarget { device_id: string; public_key: string }

/** What goes over the wire and into the table instead of the words. */
export interface SealedMessage {
    body: string
    iv: string
    /** device id -> "<nonce>.<wrapped key>", both base64. */
    keys: Record<string, string>
}

const subtle = () => globalThis.crypto.subtle

function toB64(buf: ArrayBuffer | Uint8Array): string {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
    let s = ''
    for (const b of bytes) s += String.fromCharCode(b)
    return btoa(s)
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
    const bin = atob(s)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
}

const nonce = () => globalThis.crypto.getRandomValues(new Uint8Array(12))

export function newDeviceKeys(): Promise<CryptoKeyPair> {
    return subtle().generateKey(CURVE, false, ['deriveBits']) as Promise<CryptoKeyPair>
}

export async function exportPublicKey(key: CryptoKey): Promise<string> {
    return toB64(await subtle().exportKey('raw', key))
}

const publicKeys = new Map<string, Promise<CryptoKey>>()
function importPublicKey(b64: string): Promise<CryptoKey> {
    let key = publicKeys.get(b64)
    if (!key) {
        key = subtle().importKey('raw', fromB64(b64), CURVE, true, [])
        publicKeys.set(b64, key)
        // A key that will not import is not kept, so it is retried rather than failing forever.
        key.catch(() => publicKeys.delete(b64))
    }
    return key
}

/** The key two devices share: ECDH, then HKDF. Same result from either end. */
async function pairKey(myPrivate: CryptoKey, theirPublic: string): Promise<CryptoKey> {
    const secret = await subtle().deriveBits({ name: 'ECDH', public: await importPublicKey(theirPublic) }, myPrivate, 256)
    const base = await subtle().importKey('raw', secret, 'HKDF', false, ['deriveKey'])
    return subtle().deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    )
}

/**
 * Names the sending and the receiving device inside each wrapped key, so a
 * server cannot hand a copy addressed to one device to another, or relabel
 * who sent it: the unwrap fails unless both names match.
 */
const route = (fromDevice: string, toDevice: string) => new TextEncoder().encode(`${fromDevice}>${toDevice}`)

export async function encryptMessage(text: string, myDeviceId: string, myPrivate: CryptoKey, targets: DeviceTarget[]): Promise<SealedMessage> {
    const content = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
    const iv = nonce()
    const body = await subtle().encrypt({ name: 'AES-GCM', iv }, content, new TextEncoder().encode(text))
    const raw = await subtle().exportKey('raw', content)
    const keys: Record<string, string> = {}
    for (const t of targets) {
        // One broken device key must not stop the message reaching the others.
        try {
            const wrapIv = nonce()
            const wrapped = await subtle().encrypt({ name: 'AES-GCM', iv: wrapIv, additionalData: route(myDeviceId, t.device_id) }, await pairKey(myPrivate, t.public_key), raw)
            keys[t.device_id] = `${toB64(wrapIv)}.${toB64(wrapped)}`
        } catch {
            continue
        }
    }
    return { body: toB64(body), iv: toB64(iv), keys }
}

/** Who sent a message: a copy sealed again by the reader's other device is bound to it. */
export interface MessageOrigin { senderId: string; fromDevice: string }

/**
 * A browser can delete a device's key (Chrome clears site storage when the
 * disk fills up), and the device then makes a new one nobody sealed for. The
 * reader's other device seals the message key again for the new device. Each
 * such copy names the sender and the sending device too, so a server cannot
 * pass it off as from someone else.
 */
const resealRoute = (origin: MessageOrigin, viaDevice: string, toDevice: string) =>
    new TextEncoder().encode(`reseal|${origin.senderId}|${origin.fromDevice}|${viaDevice}>${toDevice}`)

/** The reader's own device that sealed this device's copy again, or null when the sender sealed it. */
export function resealedBy(sealed: Pick<SealedMessage, 'keys'>, myDeviceId: string): string | null {
    return sealed.keys?.[myDeviceId]?.split('.')[2] || null
}

/** The message key from this device's copy, checked against the device that wrapped it. */
async function messageKey(sealed: SealedMessage, myDeviceId: string, myPrivate: CryptoKey, wrapper: DeviceTarget, origin?: MessageOrigin): Promise<ArrayBuffer | null> {
    const entry = sealed.keys?.[myDeviceId]
    if (!entry) return null
    const [wrapIv, wrapped, via] = entry.split('.')
    if (!wrapIv || !wrapped) return null
    if (via && (!origin || via !== wrapper.device_id)) return null
    const additionalData = via ? resealRoute(origin!, via, myDeviceId) : route(wrapper.device_id, myDeviceId)
    try {
        return await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(wrapIv), additionalData }, await pairKey(myPrivate, wrapper.public_key), fromB64(wrapped))
    } catch {
        return null
    }
}

async function openBody(sealed: SealedMessage, raw: ArrayBuffer): Promise<string | null> {
    try {
        const content = await subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt'])
        const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv) }, content, fromB64(sealed.body))
        return new TextDecoder().decode(plain)
    } catch {
        return null
    }
}

/**
 * The words, or null when this device was not addressed or the keys do not
 * match. `sender` is the device that wrapped this device's copy: the sending
 * device, or for a copy sealed again (see resealedBy) the reader's other device,
 * which then needs `origin`.
 */
export async function decryptMessage(sealed: SealedMessage, myDeviceId: string, myPrivate: CryptoKey, sender: DeviceTarget, origin?: MessageOrigin): Promise<string | null> {
    const raw = await messageKey(sealed, myDeviceId, myPrivate, sender, origin)
    return raw ? openBody(sealed, raw) : null
}

/**
 * New copies of the message key for the reader's other devices, made by a
 * device that can open the message. Empty when this device cannot.
 */
export async function resealMessage(sealed: SealedMessage, myDeviceId: string, myPrivate: CryptoKey, wrapper: DeviceTarget, origin: MessageOrigin, targets: DeviceTarget[]): Promise<Record<string, string>> {
    const raw = await messageKey(sealed, myDeviceId, myPrivate, wrapper, origin)
    if (!raw || await openBody(sealed, raw) === null) return {}
    const keys: Record<string, string> = {}
    for (const t of targets) {
        try {
            const wrapIv = nonce()
            const wrapped = await subtle().encrypt({ name: 'AES-GCM', iv: wrapIv, additionalData: resealRoute(origin, myDeviceId, t.device_id) }, await pairKey(myPrivate, t.public_key), raw)
            keys[t.device_id] = `${toB64(wrapIv)}.${toB64(wrapped)}.${myDeviceId}`
        } catch {
            continue
        }
    }
    return keys
}
