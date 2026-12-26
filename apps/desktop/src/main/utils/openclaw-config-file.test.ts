import { describe, it, expect, vi, afterEach } from 'vitest'
import { diffConfig, readGatewaySecret, readSecretText, revertConfig } from './openclaw-config-file'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('diffConfig', () => {
  it('names only the keys that differ', () => {
    expect(
      diffConfig(
        { a: { keep: 1, change: 1, drop: 1 }, list: [1, 2], same: [1] },
        { a: { keep: 1, change: 2, add: {} }, list: [2], same: [1] },
      ),
    ).toEqual([
      { path: ['a', 'change'], value: 2 },
      { path: ['a', 'drop'] },
      { path: ['a', 'add'], value: {} },
      { path: ['list'], value: [2] },
    ])
  })

  it('replaces a value whose kind changed', () => {
    expect(diffConfig({ model: 'a/b' }, { model: { primary: 'a/b' } })).toEqual([
      { path: ['model'], value: { primary: 'a/b' } },
    ])
  })
})

describe('readSecretText', () => {
  it('reads plain text and references to the environment', () => {
    vi.stubEnv('MY_TOKEN', 'from-env')
    expect(readSecretText('plain')).toBe('plain')
    expect(readSecretText('${MY_TOKEN}')).toBe('from-env')
    expect(readSecretText({ source: 'env', provider: 'default', id: 'MY_TOKEN' })).toBe('from-env')
  })

  it('never passes a reference on as if it were the secret', () => {
    expect(readSecretText('${NOT_SET}')).toBeUndefined()
    expect(readSecretText({ source: 'exec', provider: 'vault', id: 'x' })).toBeUndefined()
    expect(readSecretText(undefined)).toBeUndefined()
    expect(readSecretText('')).toBeUndefined()
  })
})

describe('readGatewaySecret', () => {
  it.each([
    [{ mode: 'token', token: 't', password: 'p' }, 't'],
    [{ token: 't' }, 't'],
    [{ mode: 'password', token: 't', password: 'p' }, 'p'],
    [{ password: 'p' }, 'p'],
    [{ mode: 'none' }, undefined],
    [undefined, undefined],
  ])('%j → %s', (auth, expected) => {
    expect(readGatewaySecret({ gateway: { auth } })).toBe(expected)
  })
})

describe('taking one change back', () => {
  it.each([
    ['restores, adds back and removes keys', { a: 1, b: 2 }, { a: 9, c: 3 }, { a: 9, c: 3 }, { a: 1, b: 2 }],
    ['keeps what was changed since', { a: { x: 1 } }, { a: { x: 2 } }, { a: { x: 2, y: 5 }, z: 1 }, { a: { x: 1, y: 5 }, z: 1 }],
    ['keeps a value that was set again since', { a: 1 }, { a: 2 }, { a: 3 }, { a: 3 }],
    ['removes a group it had added, once that is empty', {}, { a: { b: { c: 1 } } }, { a: { b: { c: 1 } }, d: 1 }, { d: 1 }],
    ['keeps what others put into a group it had added', {}, { a: { b: 1 } }, { a: { b: 1, own: 2 } }, { a: { own: 2 } }],
    ['takes a list as one value', { a: [1] }, { a: [1, 2] }, { a: [1, 2, 3] }, { a: [1, 2, 3] }],
    ['does nothing when the change never arrived', { a: 1 }, { a: 1, b: { c: 1 } }, { a: 1 }, { a: 1 }],
  ])('%s', (_, before, after, current, expected) => {
    expect(revertConfig(current, before, after)).toEqual(expected)
  })
})
