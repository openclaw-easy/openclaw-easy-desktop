import { describe, expect, it } from 'vitest'
import { localModelId, modelsFor, type Computer } from './localModels'

const mac = (ram: number): Computer => ({ ram, platform: 'darwin', arch: 'arm64' })
const pc = (ram: number): Computer => ({ ram, platform: 'win32', arch: 'x64' })

const fits = (computer: Computer) => Object.fromEntries(modelsFor(computer).map(({ id, fit }) => [id, fit]))
const suggestion = (computer: Computer) => modelsFor(computer).find(({ suggested }) => suggested)?.id

describe('the local models we suggest', () => {
  it.each([
    [mac(8), 'qwen3.5:4b'],
    [mac(16), 'qwen3.5:9b'],
    [mac(24), 'gemma4:12b'],
    [mac(32), 'qwen3.8:27b'],
    [mac(128), 'qwen3.8:27b'],
    [pc(8), 'qwen3.5:4b'],
    [pc(64), 'qwen3.5:9b'],
  ])('for %o are led by %s', (computer, id) => {
    expect(suggestion(computer)).toBe(id)
    expect(modelsFor(computer)[0].id).toBe(id)
  })

  it('come with a verdict for this computer', () => {
    expect(fits(mac(16))).toEqual({
      'qwen3.5:9b': 'fits',
      'qwen3.5:4b': 'fits',
      'gemma4:12b': 'slow',
      'qwen3.8:27b': 'tooBig',
      'gemma4:26b': 'tooBig',
    })
  })

  it('call the large ones slow where graphics and programs do not share the memory', () => {
    expect(fits(mac(32))['gemma4:12b']).toBe('fits')
    expect(fits(pc(32))['gemma4:12b']).toBe('slow')
    expect(fits({ ...mac(32), arch: 'x64' })['gemma4:12b']).toBe('slow')
  })

  it('count a computer that keeps some memory for its graphics as what it was sold as', () => {
    expect(suggestion(pc(14))).toBe('qwen3.5:9b')
    expect(suggestion(pc(7))).toBe('qwen3.5:4b')
  })

  it('name none when nothing runs well', () => {
    expect(suggestion(pc(4))).toBeUndefined()
    expect(new Set(Object.values(fits(pc(4))))).toEqual(new Set(['tooBig']))
  })

  it('are listed from what runs well to what does not run', () => {
    for (const ram of [4, 8, 12, 16, 24, 32, 64]) {
      const order = modelsFor(mac(ram)).map(({ fit }) => ['fits', 'slow', 'tooBig'].indexOf(fit))
      expect(order).toEqual([...order].sort())
    }
  })
})

describe('the download size', () => {
  it('depends on the computer, because Macs with Apple chips get another format', () => {
    const sizeOn = (computer: Computer) => modelsFor(computer).find(({ id }) => id === 'qwen3.5:9b')!.size
    expect(sizeOn(mac(16))).toBeGreaterThan(sizeOn(pc(16)))
  })
})

describe('the name of a model', () => {
  it.each([
    ['qwen3.5:9b', 'qwen3.5:9b'],
    ['gemma4', 'gemma4:latest'],
    ['  qwen3.5:9b ', 'qwen3.5:9b'],
    ['ollama run qwen3.5:9b', 'qwen3.5:9b'],
    ['ollama pull gemma4', 'gemma4:latest'],
  ])('is read from %j', (typed, id) => {
    expect(localModelId(typed)).toBe(id)
  })
})
