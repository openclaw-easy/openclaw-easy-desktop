import React, { useMemo } from 'react'
import DOMPurify from 'dompurify'
import { markdownToHtml } from '../../lib/markdown'

const ALLOWED = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr', 'strong', 'em', 'u', 's', 'del', 'code', 'pre',
    'a', 'ul', 'ol', 'li', 'blockquote',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'div', 'span', 'img',
  ],
  ALLOWED_ATTR: ['href', 'target', 'rel', 'class', 'src', 'alt', 'title', 'start'],
  ALLOW_DATA_ATTR: false,
}

export function MarkdownRenderer({ content }: { content: string }) {
  const html = useMemo(() => DOMPurify.sanitize(markdownToHtml(content), ALLOWED), [content])
  return (
    <div
      className="prose-chat"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        // A followed link would replace the whole app. The click can land on bold text inside the link.
        const link = (event.target as HTMLElement).closest('a')
        if (!link) return
        event.preventDefault()
        const href = link.getAttribute('href')
        if (href) void window.electronAPI.openExternal(href)
      }}
    />
  )
}
