import * as React from 'react'

/**
 * AI provider brand marks. Inline SVG so the renderer ships zero extra
 * assets and the icons can use currentColor / inherit text color in
 * disabled states.
 *
 * These are the providers' OWN brand marks — not Openclaw's. Used only
 * to make the BYOK provider radio identifiable at a glance ("which one
 * is which") rather than text-only.
 *
 * If a provider rebrands, swap the SVG body inside the matching
 * component once. Sizing is via the `size` prop; default 20px is sized
 * to match the Lucide icons used elsewhere on the screen.
 */

interface IconProps {
  size?: number
  className?: string
}

/** Anthropic mark — solid square with the Claude angle slice. */
export function AnthropicIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <rect width="256" height="256" rx="48" fill="#181818" />
      <path
        d="M88.6 71.6h28.8l52.5 113.6h-28.6l-10.7-23.9h-55.2l-10.7 23.9H36.1l52.5-113.6Zm32 65.5L102.7 96l-17.9 41.1h35.8Z"
        fill="#D77757"
      />
      <path d="M139.4 71.6h28.6l52.4 113.6H192l-52.6-113.6Z" fill="#D77757" />
    </svg>
  )
}

/** OpenAI mark — the hexagonal knot. */
export function OpenAIIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <rect width="256" height="256" rx="48" fill="#fff" />
      <path
        fill="#000"
        d="M205.4 116.5a51.7 51.7 0 0 0-4.4-42.4 52.2 52.2 0 0 0-56.3-25 52 52 0 0 0-39.2-17.5c-22.6 0-42.7 14.6-49.7 36a51.9 51.9 0 0 0-34.8 25.1 52.3 52.3 0 0 0 6.4 61.4 51.7 51.7 0 0 0 4.4 42.5 52.2 52.2 0 0 0 56.3 25 52 52 0 0 0 39.2 17.5c22.7 0 42.7-14.6 49.7-36a51.9 51.9 0 0 0 34.8-25.2 52.3 52.3 0 0 0-6.4-61.4Zm-77.7 108.7a38.7 38.7 0 0 1-24.9-9l1.2-.7 41.4-23.9a6.8 6.8 0 0 0 3.4-5.9V128l17.5 10.1.2.2v48.4a38.9 38.9 0 0 1-38.8 38.5Zm-83.5-35.7a38.7 38.7 0 0 1-4.6-26l1.2.7 41.4 24a6.7 6.7 0 0 0 6.8 0l50.6-29.2v20.2a.7.7 0 0 1-.3.5l-41.8 24.2a38.9 38.9 0 0 1-53.2-14.4Zm-10.9-90.6a38.6 38.6 0 0 1 20.2-17v49.3a6.7 6.7 0 0 0 3.4 5.9l50.4 29-17.5 10.1a.7.7 0 0 1-.6 0l-41.9-24.2a38.9 38.9 0 0 1-14-53.1Zm143.7 33.4-50.4-29.3 17.4-10a.7.7 0 0 1 .7 0l41.9 24.1a38.9 38.9 0 0 1-6 70.2v-49.2a6.7 6.7 0 0 0-3.6-5.8Zm17.4-26.1-1.2-.7-41.3-24a6.7 6.7 0 0 0-6.8 0L94.4 110.7V90.5a.7.7 0 0 1 .3-.5l41.8-24.1a38.9 38.9 0 0 1 57.7 40.3Zm-109.4 36 -17.4-10.1a.7.7 0 0 1-.3-.5V83.4a38.9 38.9 0 0 1 63.8-29.9l-1.2.7L88.6 78a6.8 6.8 0 0 0-3.4 5.9Zm9.5-20.4 22.5-13 22.6 13v26l-22.5 13-22.5-13Z"
      />
    </svg>
  )
}

/** Google Gemini mark — the four-pointed star. */
export function GoogleGeminiIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <rect width="256" height="256" rx="48" fill="#fff" />
      <defs>
        <linearGradient id="gemini-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#4796E3" />
          <stop offset="50%" stopColor="#9168C0" />
          <stop offset="100%" stopColor="#FF6363" />
        </linearGradient>
      </defs>
      <path
        d="M128 40 C128 88 88 128 40 128 C88 128 128 168 128 216 C128 168 168 128 216 128 C168 128 128 88 128 40 Z"
        fill="url(#gemini-grad)"
      />
    </svg>
  )
}

/** Venice AI mark — circular V monogram. Venice's public brand color is #DCAB6B. */
export function VeniceIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <rect width="256" height="256" rx="48" fill="#0C0E12" />
      <path
        d="M64 72 L128 192 L192 72 L168 72 L128 148 L88 72 Z"
        fill="#DCAB6B"
      />
    </svg>
  )
}

/** OpenRouter mark — directional arrow on dark. */
export function OpenRouterIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} className={className} aria-hidden="true">
      <rect width="256" height="256" rx="48" fill="#0F1117" />
      <circle cx="80" cy="128" r="20" fill="none" stroke="#9CA3AF" strokeWidth="10" />
      <circle cx="176" cy="80" r="14" fill="#fff" />
      <circle cx="176" cy="176" r="14" fill="#fff" />
      <path d="M98 119 L162 84" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
      <path d="M98 137 L162 172" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
    </svg>
  )
}

/** Resolves a provider id to its icon component. */
export function XaiIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="-4 -4 32 32" width={size} height={size} className={className} aria-hidden="true">
      <rect x="-4" y="-4" width="32" height="32" rx="6" fill="#fff" />
      <path
        fill="#000"
        d="M6.469 8.776 16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9 2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z"
      />
    </svg>
  )
}

export function GitHubIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="-4 -4 32 32" width={size} height={size} className={className} aria-hidden="true">
      <rect x="-4" y="-4" width="32" height="32" rx="6" fill="#fff" />
      <path
        fill="#000"
        d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
      />
    </svg>
  )
}

export function ProviderIcon({
  provider,
  size = 20,
  className,
}: {
  provider: string
  size?: number
  className?: string
}) {
  switch (provider) {
    case 'anthropic':
      return <AnthropicIcon size={size} className={className} />
    case 'openai':
      return <OpenAIIcon size={size} className={className} />
    case 'google':
      return <GoogleGeminiIcon size={size} className={className} />
    case 'venice':
      return <VeniceIcon size={size} className={className} />
    case 'openrouter':
      return <OpenRouterIcon size={size} className={className} />
    case 'xai':
      return <XaiIcon size={size} className={className} />
    case 'github-copilot':
      return <GitHubIcon size={size} className={className} />
    default:
      return null
  }
}
