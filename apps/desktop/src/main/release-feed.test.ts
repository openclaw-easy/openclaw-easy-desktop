import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLatestRelease } from './release-feed'

const answer = (status: number, body: object) =>
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }))

afterEach(() => { vi.unstubAllGlobals() })

describe('the newest release on GitHub', () => {
  it('has a download for each kind of computer', async () => {
    const names = [
      'Openclaw-Easy-2026.12.26-arm64.dmg',
      'Openclaw-Easy-2026.12.26-arm64.dmg.blockmap',
      'Openclaw-Easy-2026.12.26-x64.dmg',
      'OpenclawEasy-Setup.exe',
      'Openclaw.Easy-2026.12.26.AppImage',
      'latest-mac.yml',
    ]
    answer(200, {
      tag_name: 'v2026.12.26',
      published_at: '2026-12-27T10:00:00Z',
      assets: names.map((name) => ({ name, browser_download_url: `https://example.com/${name}` })),
    })
    expect(await fetchLatestRelease()).toEqual({
      version: '2026.12.26',
      releaseDate: '2026-12-27T10:00:00Z',
      downloads: {
        'mac-arm64': 'https://example.com/Openclaw-Easy-2026.12.26-arm64.dmg',
        'mac-x64': 'https://example.com/Openclaw-Easy-2026.12.26-x64.dmg',
        'win-x64': 'https://example.com/OpenclawEasy-Setup.exe',
        'linux-x64': 'https://example.com/Openclaw.Easy-2026.12.26.AppImage',
      },
    })
  })

  it('reports that GitHub did not answer properly', async () => {
    answer(403, {})
    await expect(fetchLatestRelease()).rejects.toThrow('HTTP 403')
  })
})
