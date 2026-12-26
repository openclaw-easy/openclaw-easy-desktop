import { describe, it, expect, vi, beforeEach } from 'vitest'

const autoUpdaterMock = vi.hoisted(() => ({
  autoDownload: true,
  autoInstallOnAppQuit: true,
  logger: {} as unknown,
  on: vi.fn(),
  checkForUpdates: vi.fn(),
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
}))

vi.mock('electron-updater', () => ({ autoUpdater: autoUpdaterMock }))

import { AppUpdater, isNewerSemver, type AppUpdaterDeps } from './app-updater'

const makeDeps = (over: Partial<AppUpdaterDeps> = {}): AppUpdaterDeps => ({
  getWindow: () => null,
  isEnabled: async () => true,
  isPackaged: true,
  currentVersion: '2026.9.12',
  beforeInstall: async () => {},
  onInstallFailed: () => {},
  ...over,
})

const fire = (event: string, payload?: unknown) => {
  for (const [name, listener] of autoUpdaterMock.on.mock.calls) if (name === event) listener(payload)
}

beforeEach(() => {
  autoUpdaterMock.autoDownload = true
  autoUpdaterMock.autoInstallOnAppQuit = true
  autoUpdaterMock.on.mockReset()
  autoUpdaterMock.checkForUpdates.mockReset()
  autoUpdaterMock.downloadUpdate.mockReset()
  autoUpdaterMock.quitAndInstall.mockReset()
})

describe('isNewerSemver', () => {
  it('compares date-based versions numerically, not as strings', () => {
    // The bug a string compare produces: "2026.9.9" > "2026.9.20".
    expect(isNewerSemver('2026.9.20', '2026.9.9')).toBe(true)
    expect(isNewerSemver('2026.9.9', '2026.9.20')).toBe(false)
  })

  it('detects a newer release across each segment', () => {
    expect(isNewerSemver('2026.9.20', '2026.9.12')).toBe(true)
    expect(isNewerSemver('2026.10.1', '2026.9.30')).toBe(true)
    expect(isNewerSemver('2027.1.1', '2026.12.31')).toBe(true)
  })

  it('treats the same version as not newer', () => {
    expect(isNewerSemver('2026.9.20', '2026.9.20')).toBe(false)
  })

  it('tolerates a v prefix and a prerelease suffix', () => {
    expect(isNewerSemver('v2026.9.20', '2026.9.12')).toBe(true)
    expect(isNewerSemver('2026.9.20-beta.1', '2026.9.12')).toBe(true)
  })

  it('handles missing segments without claiming a downgrade is newer', () => {
    expect(isNewerSemver('2026.9', '2026.9.1')).toBe(false)
    expect(isNewerSemver('2026.10', '2026.9.1')).toBe(true)
  })
})

describe('AppUpdater consent guarantees', () => {
  it('disables automatic download and install-on-quit', () => {
    new AppUpdater(makeDeps()).init()
    expect(autoUpdaterMock.autoDownload).toBe(false)
    expect(autoUpdaterMock.autoInstallOnAppQuit).toBe(false)
  })

  it('never downloads when the user has turned updates off', async () => {
    const updater = new AppUpdater(makeDeps({ isEnabled: async () => false }))
    const result = await updater.check()
    expect(result.hasUpdate).toBe(false)
    expect(autoUpdaterMock.checkForUpdates).not.toHaveBeenCalled()
  })

  it('does nothing in an unpackaged build, where there is no feed', async () => {
    const updater = new AppUpdater(makeDeps({ isPackaged: false }))
    await updater.check()
    await updater.download()
    await updater.install()
    expect(autoUpdaterMock.checkForUpdates).not.toHaveBeenCalled()
    expect(autoUpdaterMock.downloadUpdate).not.toHaveBeenCalled()
    expect(autoUpdaterMock.quitAndInstall).not.toHaveBeenCalled()
  })

  it('reports no update when the feed offers the same or an older version', async () => {
    autoUpdaterMock.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '2026.9.12' } })
    const result = await new AppUpdater(makeDeps()).check()
    expect(result.hasUpdate).toBe(false)
  })

  it('reports an update when the feed offers a newer version', async () => {
    autoUpdaterMock.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '2026.9.20' } })
    const result = await new AppUpdater(makeDeps()).check()
    expect(result).toEqual({ hasUpdate: true, latestVersion: '2026.9.20' })
  })

  it('offers no version that this system is too old for, and says why', async () => {
    // electron-updater compares minimumSystemVersion of the feed with this system.
    autoUpdaterMock.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '2026.9.20' } })
    const result = await new AppUpdater(makeDeps()).check()
    expect(result).toEqual({ hasUpdate: false, needsNewerSystem: true, latestVersion: '2026.9.20' })
  })

  it('looks for updates when the user asks, even with automatic checks off', async () => {
    autoUpdaterMock.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '2026.9.20' } })
    const updater = new AppUpdater(makeDeps({ isEnabled: async () => false }))
    expect((await updater.check({ askedByUser: true })).hasUpdate).toBe(true)
  })

  it('refuses to install before a download has completed', async () => {
    const updater = new AppUpdater(makeDeps())
    updater.init()
    await updater.install()
    expect(autoUpdaterMock.quitAndInstall).not.toHaveBeenCalled()
  })

  it('installs only after the app has finished getting ready to close, and only once', async () => {
    const order: string[] = []
    autoUpdaterMock.quitAndInstall.mockImplementation(() => { order.push('install') })
    const updater = new AppUpdater(makeDeps({
      beforeInstall: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        order.push('assistant stopped')
      },
    }))
    updater.init()
    fire('update-downloaded', { version: '2026.9.20' })
    await Promise.all([updater.install(), updater.install()])
    expect(order).toEqual(['assistant stopped', 'install'])
  })

  it('lets the app carry on, and try again, when the installer refuses the update', async () => {
    const onInstallFailed = vi.fn()
    const updater = new AppUpdater(makeDeps({ onInstallFailed }))
    updater.init()
    fire('update-downloaded', { version: '2026.9.20' })
    await updater.install()
    fire('error', new Error('signature mismatch'))
    expect(onInstallFailed).toHaveBeenCalledTimes(1)
    fire('error', new Error('something unrelated'))
    expect(onInstallFailed).toHaveBeenCalledTimes(1)
  })

  it('lets the app carry on, and try again, when it could not get ready to close', async () => {
    const onInstallFailed = vi.fn()
    const beforeInstall = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined)
    const updater = new AppUpdater(makeDeps({ onInstallFailed, beforeInstall }))
    updater.init()
    fire('update-downloaded', { version: '2026.9.20' })
    await expect(updater.install()).rejects.toThrow('disk full')
    expect(onInstallFailed).toHaveBeenCalledTimes(1)
    await updater.install()
    expect(autoUpdaterMock.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('wires listeners only once across repeated init calls', () => {
    const updater = new AppUpdater(makeDeps())
    updater.init()
    const first = autoUpdaterMock.on.mock.calls.length
    updater.init()
    expect(autoUpdaterMock.on.mock.calls.length).toBe(first)
  })

  it('surfaces a download failure instead of leaving the UI stuck', async () => {
    autoUpdaterMock.downloadUpdate.mockRejectedValue(new Error('network down'))
    const updater = new AppUpdater(makeDeps())
    await expect(updater.download()).rejects.toThrow('network down')
  })
})
