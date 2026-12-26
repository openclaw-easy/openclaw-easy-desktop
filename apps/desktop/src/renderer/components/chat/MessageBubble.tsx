import React, { memo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChatMedia } from '../../gateway/chat-rows';
import { cn } from '../../lib/utils';
import { IconButton } from '../ui/button';
import { ChatMediaItem, InlineImage } from './ChatMediaItem';
import { MarkdownRenderer } from './MarkdownRenderer';

interface MessageBubbleProps {
  role: 'user' | 'assistant';
  content: string;
  media?: ChatMedia[];
  sessionKey: string;
  timestamp?: number;
  /** Shown under the message, for example that it was not sent. */
  footer?: React.ReactNode;
}

// Shows pictures in what the user wrote: ![alt](url), an address of a picture on its own line, and data URIs.
function renderUserContentWithImages(content: string) {
  const parts: { type: 'text' | 'image'; value: string }[] = [];
  let lastIndex = 0;

  // Group 1: URL from markdown syntax; Group 2: raw URL or data URI
  const combinedRe = /!\[[^\]]*\]\(((?:https?:\/\/[^\s)]+)|(?:data:image\/[^)]+))\)|(?:^|\n)((?:https?:\/\/\S+\.(?:png|jpe?g|gif|webp|svg)(?:\?[^\s]*)?)|(?:data:image\/[^;]+;base64,[^\s]+))(?:\n|$)/gi;
  let match: RegExpExecArray | null;

  while ((match = combinedRe.exec(content)) !== null) {
    const url = match[1] || match[2];
    const matchStart = match.index;
    const matchEnd = combinedRe.lastIndex;

    if (matchStart > lastIndex) {
      const text = content.slice(lastIndex, matchStart).trim();
      if (text) parts.push({ type: 'text', value: text });
    }

    parts.push({ type: 'image', value: url });
    lastIndex = matchEnd;
  }

  if (lastIndex < content.length) {
    const text = content.slice(lastIndex).trim();
    if (text) parts.push({ type: 'text', value: text });
  }

  if (!parts.some((p) => p.type === 'image')) {
    return <div className="whitespace-pre-wrap break-words">{content}</div>;
  }

  return (
    <div className="space-y-2">
      {parts.map((part, i) =>
        part.type === 'image' ? (
          <InlineImage key={i} src={part.value} name="" />
        ) : (
          <div key={i} className="whitespace-pre-wrap break-words">
            {part.value}
          </div>
        )
      )}
    </div>
  );
}

export const MessageBubble = memo(function MessageBubble({ role, content, media = [], sessionKey, timestamp, footer }: MessageBubbleProps) {
  const { t, i18n } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error('Failed to copy:', error);
    }
  };

  const isUser = role === 'user';

  return (
    <div className={cn('group flex flex-col', isUser ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'flex min-w-0 max-w-full gap-3 px-4 py-3 text-base',
          isUser ? 'max-w-[82%] flex-col rounded-out bg-sea-tint text-ink' : 'flex-col-reverse rounded-say border bg-card',
        )}
      >
        {media.length > 0 && (
          <div className="space-y-2">
            {media.map((item, i) => (
              <ChatMediaItem key={item.artifactId ?? i} media={item} sessionKey={sessionKey} />
            ))}
          </div>
        )}
        {content && <div className="min-w-0">{isUser ? renderUserContentWithImages(content) : <MarkdownRenderer content={content} />}</div>}
      </div>
      {footer}
      <div className={cn('flex h-7 items-center gap-1 px-1 text-xs text-soft', isUser && 'flex-row-reverse')}>
        {timestamp && <time>{new Date(timestamp).toLocaleTimeString(i18n.language, { timeStyle: 'short' })}</time>}
        {content && (
          <IconButton
            icon={copied ? Check : Copy}
            label={t('chat.copyMessage')}
            onClick={handleCopy}
            className={cn(
              'h-7 w-7 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 [&>svg]:h-4 [&>svg]:w-4',
              copied && 'text-ok opacity-100',
            )}
          />
        )}
      </div>
    </div>
  );
});
