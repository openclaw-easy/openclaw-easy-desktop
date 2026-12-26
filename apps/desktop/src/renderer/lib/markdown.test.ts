import { describe, expect, it } from 'vitest'
import { markdownToHtml } from './markdown'

describe('markdownToHtml', () => {
  it('colours code whose language it knows', () => {
    const html = markdownToHtml('```python\nfor name in names:\n    print("hi")\n```')
    expect(html).toContain('<span class="hljs-keyword">for</span>')
    expect(html).toContain('<span class="hljs-string">&quot;hi&quot;</span>')
  })

  it('leaves other code as it is, without letting it become part of the page', () => {
    const html = markdownToHtml('```madeup\n<b>bold</b>\n```')
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;')
    expect(html).not.toContain('hljs-')
  })

  it('keeps single line breaks and makes tables', () => {
    expect(markdownToHtml('one\ntwo')).toContain('one<br>two')
    expect(markdownToHtml('| a | b |\n| - | - |\n| 1 | 2 |')).toContain('<table>')
  })
})
