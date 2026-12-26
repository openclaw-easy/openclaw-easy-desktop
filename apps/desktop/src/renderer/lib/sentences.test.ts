import { expect, it } from 'vitest'
import { sentences } from './sentences'

it('puts a space between sentences only where the language has one', () => {
  expect(sentences('de', 'Eins.', false, 'Zwei.')).toBe('Eins. Zwei.')
  expect(sentences('ja', '一。', undefined, '二。')).toBe('一。二。')
  expect(sentences('zh-CN', '一。', '二。')).toBe('一。二。')
})
