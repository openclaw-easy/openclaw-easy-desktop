import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as http from 'http'
import type { AddressInfo } from 'net'
import type { ModelDownloadProgress } from '../shared/localModels'
import { ModelManager } from './model-manager'

/** Stands in for Ollama's own server. */
describe('ModelManager', () => {
  let server: http.Server
  let url: string
  let manager: ModelManager
  let requests: Array<{ method: string; path: string; body: any }>
  let installed: Array<{ name: string; size: number; modified_at: string }>
  let pullLines: object[]
  let freeSpace: number

  beforeEach(async () => {
    requests = []
    installed = [
      { name: 'qwen3:8b', size: 5_225_388_164, modified_at: '2026-12-01T10:00:00Z' },
      { name: 'minimax-m2:latest', size: 812_000_000, modified_at: '2026-12-02T10:00:00Z' },
    ]
    pullLines = [{ status: 'success' }]
    freeSpace = 500e9
    server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : undefined
        requests.push({ method: req.method!, path: req.url!, body })
        if (req.url === '/api/version') return res.end('{"version":"0.12.0"}')
        if (req.url === '/api/tags') return res.end(JSON.stringify({ models: installed }))
        if (req.url === '/api/pull') return res.end(pullLines.map((line) => JSON.stringify(line)).join('\n'))
        if (req.url === '/api/delete') {
          const found = installed.some(({ name }) => name === body.model)
          installed = installed.filter(({ name }) => name !== body.model)
          res.statusCode = found ? 200 : 404
          return res.end(found ? '' : JSON.stringify({ error: `model '${body.model}' not found` }))
        }
        res.statusCode = 404
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    manager = new ModelManager(url, () => null, async () => freeSpace)
  })
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  const pulls = () => requests.filter(({ path }) => path === '/api/pull')

  it('lists installed models with their full names', async () => {
    expect(await manager.listInstalledModels()).toEqual([
      { id: 'qwen3:8b', size: 5_225_388_164 },
      { id: 'minimax-m2:latest', size: 812_000_000 },
    ])
  })

  it('has no models when Ollama is not on this computer', async () => {
    const absent = new ModelManager('http://127.0.0.1:9', () => null)
    expect(await absent.checkOllamaAvailable()).toBe(false)
    expect(await absent.listInstalledModels()).toEqual([])
    expect(await absent.installModel('qwen3:8b')).toEqual({ success: false, reason: 'notRunning' })
  })

  it('downloads exactly the version that was asked for', async () => {
    pullLines = [
      { status: 'pulling manifest' },
      { status: 'pulling a', digest: 'a', total: 300, completed: 150 },
      { status: 'pulling a', digest: 'a', total: 300, completed: 300 },
      { status: 'pulling b', digest: 'b', total: 100, completed: 50 },
      { status: 'verifying sha256 digest' },
      { status: 'success' },
    ]
    const progress: ModelDownloadProgress[] = []
    expect(await manager.installModel('qwen3:14b', (step) => progress.push(step))).toEqual({ success: true })
    expect(pulls().map(({ body }) => body.model)).toEqual(['qwen3:14b'])
    expect(progress).toEqual([
      { modelName: 'qwen3:14b', status: 'preparing', progress: 0 },
      { modelName: 'qwen3:14b', status: 'downloading', progress: 50 },
      { modelName: 'qwen3:14b', status: 'downloading', progress: 100 },
      { modelName: 'qwen3:14b', status: 'downloading', progress: 88 },
      { modelName: 'qwen3:14b', status: 'verifying', progress: 100 },
      { modelName: 'qwen3:14b', status: 'ended', progress: 100 },
    ])
  })

  it('stops a download as soon as Ollama says that it is too large', async () => {
    freeSpace = 3e9
    pullLines = [
      { status: 'pulling manifest' },
      { status: 'pulling a', digest: 'a', total: 1e6, completed: 1e6 },
      { status: 'pulling b', digest: 'b', total: 40e9 },
      { status: 'success' },
    ]
    expect(await manager.installModel('qwen3.8:27b')).toEqual({ success: false, reason: 'noSpace', space: { needed: 42e9, free: 3e9 } })
  })

  it('needs space only for what is still missing when a download is continued', async () => {
    freeSpace = 3e9
    pullLines = [{ status: 'pulling a', digest: 'a', total: 6.5e9, completed: 6e9 }, { status: 'success' }]
    expect(await manager.installModel('qwen3.5:9b')).toEqual({ success: true })
  })

  it('downloads when the free space cannot be read', async () => {
    const unreadable = async () => Promise.reject(new Error('ENOENT'))
    pullLines = [{ status: 'pulling a', digest: 'a', total: 6.5e9 }, { status: 'success' }]
    expect(await new ModelManager(url, () => null, unreadable).installModel('qwen3.5:9b')).toEqual({ success: true })
  })

  it.each([
    [[{ status: 'pulling manifest' }, { error: 'max retries exceeded' }], { success: false, message: 'max retries exceeded' }],
    [[{ status: 'pulling manifest' }, { error: 'pull model manifest: file does not exist' }], { success: false, reason: 'unknownModel' }],
    [[{ status: 'pulling manifest' }], { success: false, reason: 'interrupted' }],
  ])('reports a download that failed (%#)', async (lines, failure) => {
    pullLines = lines
    expect(await manager.installModel('nope')).toEqual(failure)
    expect(pulls()).toHaveLength(1)
  })

  it('removes only the model that was named', async () => {
    expect((await manager.removeModel('minimax')).success).toBe(false)
    expect((await manager.removeModel('qwen3')).success).toBe(false)
    expect(installed).toHaveLength(2)

    expect(await manager.removeModel('qwen3:8b')).toEqual({ success: true })
    expect(installed.map(({ name }) => name)).toEqual(['minimax-m2:latest'])
  })
})
