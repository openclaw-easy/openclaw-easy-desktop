import hljs from 'highlight.js'
import { Marked } from 'marked'

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const language = lang?.split(/\s/)[0]
      if (!language || !hljs.getLanguage(language)) return false
      return `<pre><code>${hljs.highlight(text, { language, ignoreIllegals: true }).value}</code></pre>`
    },
  },
})

/** Not safe to show yet: the text can contain HTML of its own. */
export function markdownToHtml(text: string): string {
  return marked.parse(text, { async: false })
}
