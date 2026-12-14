/**
 * This device's chat key pair, kept in IndexedDB. IndexedDB stores the
 * CryptoKey object itself, so the non-extractable private key survives a
 * reload without ever being turned into bytes a script could read.
 *
 * One pair per signed-in account on this browser. Clearing site data loses
 * it: messages sent before that can no longer be opened here, which is the
 * price of nobody else holding the key.
 */

import { newDeviceKeys } from './chatCrypto'

export interface DeviceIdentity {
    id: string
    keys: CryptoKeyPair
}

const DB = 'om-chat'
const STORE = 'devices'

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1)
        req.onupgradeneeded = () => req.result.createObjectStore(STORE)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
    })
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE))
        req.onsuccess = () => resolve(req.result as T)
        req.onerror = () => reject(req.error)
    })
}

/** This device's identity for the account, made on first use. Null where IndexedDB or Web Crypto is missing. */
export async function loadDevice(userId: string): Promise<DeviceIdentity | null> {
    if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return null
    try {
        const db = await openDb()
        const found = await run<DeviceIdentity | undefined>(db, 'readonly', s => s.get(userId))
        if (found?.id && found.keys?.privateKey) return found
        const made: DeviceIdentity = { id: crypto.randomUUID(), keys: await newDeviceKeys() }
        await run(db, 'readwrite', s => s.put(made, userId))
        return made
    } catch {
        return null
    }
}
