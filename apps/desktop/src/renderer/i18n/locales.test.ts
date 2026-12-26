import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import ja from './locales/ja.json'
import pt from './locales/pt.json'
import zh from './locales/zh.json'

type Texts = { [key: string]: string | Texts }

const flatten = (texts: Texts, prefix = ''): Array<[string, string]> =>
  Object.entries(texts).flatMap(([key, value]): Array<[string, string]> =>
    typeof value === 'string' ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`),
  )

const placeholders = (text: string) => [...new Set(text.match(/\{\{\s*\w+/g))].sort()

describe.each(Object.entries({ de, es, ja, pt, zh }))('the texts in %s', (_, translated) => {
  const english = new Map(flatten(en))
  const texts = new Map(flatten(translated))

  it('are the same ones as in English', () => {
    expect([...texts.keys()].sort()).toEqual([...english.keys()].sort())
  })

  it('fill in the same values', () => {
    const different = [...texts].filter(([key, text]) => `${placeholders(text)}` !== `${placeholders(english.get(key) ?? '')}`)
    expect(different).toEqual([])
  })
})

it('the interface asks only for texts that exist', () => {
  const root = join(__dirname, '..')
  const existing = new Set(flatten(en).flatMap(([key]) => [key, key.replace(/_(one|other)$/, '')]))
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))
  const asked = files.flatMap((name) =>
    [...readFileSync(join(root, name), 'utf8').matchAll(/\bt\(([^()]*)/g)].flatMap(([, args]) =>
      [...args.matchAll(/'(\w+(?:\.\w+)+)'/g)].map(([, key]) => ({ name, key })),
    ),
  )
  expect(asked.length).toBeGreaterThan(500)
  expect(asked.filter(({ key }) => !existing.has(key))).toEqual([])
})
