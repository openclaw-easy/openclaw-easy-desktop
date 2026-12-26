import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { makePrivate } from './private-files'

const modeOf = (file: string) => fs.statSync(file).mode & 0o777

describe.skipIf(process.platform === 'win32')('makePrivate', () => {
  let dir: string
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-files-')) })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('closes the folder and its files for other accounts and keeps what the owner may do', () => {
    fs.chmodSync(dir, 0o755)
    fs.writeFileSync(path.join(dir, 'openclaw.json'), '{}')
    fs.chmodSync(path.join(dir, 'openclaw.json'), 0o644)
    fs.writeFileSync(path.join(dir, 'run.sh'), '')
    fs.chmodSync(path.join(dir, 'run.sh'), 0o755)
    makePrivate(dir)
    expect(modeOf(dir)).toBe(0o700)
    expect(modeOf(path.join(dir, 'openclaw.json'))).toBe(0o600)
    expect(modeOf(path.join(dir, 'run.sh'))).toBe(0o700)
  })

  it('does not mind a folder that is not there yet, or a broken link in it', () => {
    makePrivate(path.join(dir, 'missing'))
    fs.symlinkSync(path.join(dir, 'gone'), path.join(dir, 'link'))
    expect(() => makePrivate(dir)).not.toThrow()
  })
})
