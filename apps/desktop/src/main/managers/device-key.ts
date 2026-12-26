import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { PRIVATE_DIR, PRIVATE_FILE } from './private-files'

export interface DeviceKey {
  /** SHA-256 of the raw public key, as the Gateway computes it. */
  id: string
  publicKey: Buffer
  privateKeyPem: string
}

/**
 * The key this installation signs in to the Gateway with. Created on first use, by
 * whoever asks first, so that everyone gets the same one. Nothing here waits, so two
 * callers cannot create two.
 */
export function deviceKey(file: string): DeviceKey {
  return read(file) ?? create(file)
}

function read(file: string): DeviceKey | null {
  if (!fs.existsSync(file)) return null
  // Fails when the file cannot be read right now: a new key would replace a good one.
  const saved = fs.readFileSync(file, 'utf8')
  try {
    const { privateKeyPem, publicKeyHex } = JSON.parse(saved)
    const publicKey = Buffer.from(publicKeyHex, 'hex')
    return privateKeyPem && publicKey.length === 32 ? withId(publicKey, privateKeyPem) : null
  } catch {
    return null
  }
}

function create(file: string): DeviceKey {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'der' },
  })
  // The raw key is the last 32 of the 44 bytes.
  const raw = publicKey.subarray(-32)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: PRIVATE_DIR })
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ privateKeyPem: privateKey, publicKeyHex: raw.toString('hex') }), { mode: PRIVATE_FILE })
  fs.renameSync(`${file}.tmp`, file)
  return withId(raw, privateKey)
}

const withId = (publicKey: Buffer, privateKeyPem: string): DeviceKey => ({
  id: crypto.createHash('sha256').update(publicKey).digest('hex'),
  publicKey,
  privateKeyPem,
})
