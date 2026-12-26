import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { SettingsManager } from './settings-manager'

let home: string
const saved = (settings: object) => {
  fs.mkdirSync(path.join(home, '.openclaw'), { recursive: true })
  fs.writeFileSync(path.join(home, '.openclaw', 'desktop-settings.json'), JSON.stringify(settings))
}
const shouldStart = () => new SettingsManager(home, () => []).shouldStartAssistantAtLaunch()

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-manager-'))
})
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

describe('starting the assistant when the app opens', () => {
  it('stays off for people who never asked for it', async () => {
    expect(await shouldStart()).toBe(false)
    saved({ startOnBoot: false })
    expect(await shouldStart()).toBe(false)
  })

  it('starts for people who chose to start with the computer', async () => {
    saved({ startOnBoot: true })
    expect(await shouldStart()).toBe(true)
    expect(await shouldStart()).toBe(true)
  })

  it('starts once more for people who had it on when the app closed', async () => {
    saved({ startOnBoot: false, resumeAssistant: true })
    expect(await shouldStart()).toBe(true)
    expect(await shouldStart()).toBe(false)
  })
})

describe('the settings file', () => {
  const file = () => path.join(home, '.openclaw', 'desktop-settings.json')
  const onSystem = (...languages: string[]) => new SettingsManager(home, () => languages).getSettings()

  it.each([
    [['de-AT', 'en-US'], 'de'],
    [['fr-FR', 'pt-BR'], 'pt'],
    [['zh-Hans-CN'], 'zh'],
    [['fr-FR'], 'en'],
    [[], 'en'],
  ])('starts in the first language of the system that the app speaks (%j)', async (languages, expected) => {
    expect((await onSystem(...languages)).language).toBe(expected)
  })

  it('keeps the language of people who already use the app', async () => {
    saved({ language: 'en' })
    expect((await onSystem('de-DE')).language).toBe('en')
    saved({ minimizeToTray: true })
    expect((await onSystem('de-DE')).language).toBe('en')
  })

  it('uses the defaults, and keeps the file, when it cannot be read', async () => {
    saved({})
    fs.writeFileSync(file(), '{"minimizeToTray": fal')
    expect((await onSystem()).minimizeToTray).toBe(true)
    expect(fs.readFileSync(file(), 'utf8')).toBe('{"minimizeToTray": fal')
  })
})
