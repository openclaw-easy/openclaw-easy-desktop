import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { deviceKey } from './device-key'

let dir: string
let file: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'device-key-'))
  file = path.join(dir, '.openclaw', 'desktop_device_key.json')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('deviceKey', () => {
  it('gives the same answer before and after the first connection, also in a folder that is not there yet', () => {
    const { id } = deviceKey(file)
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(deviceKey(file).id).toBe(id)
    expect(fs.readdirSync(path.dirname(file))).toEqual([path.basename(file)])
  })

  it('keeps the key of an earlier version', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'der' },
    })
    const raw = publicKey.subarray(-32)
    const saved = JSON.stringify({ privateKeyPem: privateKey, publicKeyHex: raw.toString('hex') })
    fs.mkdirSync(path.dirname(file))
    fs.writeFileSync(file, saved)

    const key = deviceKey(file)
    expect(key.id).toBe(crypto.createHash('sha256').update(raw).digest('hex'))
    expect(key.privateKeyPem).toBe(privateKey)
    expect(fs.readFileSync(file, 'utf8')).toBe(saved)
  })

  it('signs with the key that belongs to the id', () => {
    const { id, publicKey, privateKeyPem } = deviceKey(file)
    expect(crypto.createHash('sha256').update(publicKey).digest('hex')).toBe(id)
    const signature = crypto.sign(null, Buffer.from('text'), privateKeyPem)
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), publicKey])
    const verifier = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' })
    expect(crypto.verify(null, Buffer.from('text'), verifier, signature)).toBe(true)
  })

  it.each(['', '{"privateKeyPem":"', '{}'])('replaces a file it cannot use: %s', (broken) => {
    fs.mkdirSync(path.dirname(file))
    fs.writeFileSync(file, broken)
    const { id } = deviceKey(file)
    expect(deviceKey(file).id).toBe(id)
  })

  it.skipIf(process.platform === 'win32')('lets only this account read the key', () => {
    deviceKey(file)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
  })
})
