import { describe, it, expect } from 'vitest'
import { parseJson5, Json5SyntaxError } from './json5'

describe('parseJson5', () => {
  it('reads a hand-written OpenClaw config', () => {
    expect(
      parseJson5(`\ufeff// my settings
{
  /* the bot */
  channels: {
    telegram: { botToken: '123:abc', allowFrom: ["tg:1", 'tg:2',], },
  },
  gateway: { port: 18_789 },
}`.replace('18_789', '18789')),
    ).toEqual({
      channels: { telegram: { botToken: '123:abc', allowFrom: ['tg:1', 'tg:2'] } },
      gateway: { port: 18789 },
    })
  })

  it.each([
    ['0xFF', 255],
    ['.5', 0.5],
    ['5.', 5],
    ['+1e3', 1000],
    ['-2', -2],
    ['-Infinity', -Infinity],
    ["'it\\'s'", "it's"],
    ['"a\\\nb"', 'ab'],
    ['"a\\\r\nb"', 'ab'],
    ['"\\x41\\u00e9\\n"', 'Aé\n'],
    ['"https://x.y/*not a comment*/"', 'https://x.y/*not a comment*/'],
    ['[1,2,]', [1, 2]],
    ['null', null],
    ['{größe: 1, $include: "a", _b9: 2}', { größe: 1, $include: 'a', _b9: 2 }],
  ])('reads %s', (source, expected) => {
    expect(parseJson5(source as string)).toEqual(expected)
  })

  it('keeps a "__proto__" key as data', () => {
    const parsed = parseJson5('{ __proto__: { polluted: true } }') as any
    expect(parsed.polluted).toBeUndefined()
    expect(Object.keys(parsed)).toEqual(['__proto__'])
  })

  it.each(['', '   ', '{', '{a:1', '{a 1}', '{a:1 b:2}', '[1 2]', '[,]', '{,}', '"open', '/* open', '{} {}', '{a:}', 'tru', '01', '"\\1"', '{1a:1}'])(
    'rejects %j',
    (source) => {
      expect(() => parseJson5(source)).toThrow(Json5SyntaxError)
    },
  )

  it('says where the mistake is', () => {
    expect(() => parseJson5('{\n  a: 1,\n  b: ]\n}')).toThrow('Unexpected "]" (line 3, column 6)')
  })
})
