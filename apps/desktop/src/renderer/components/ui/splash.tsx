import { BrandLobster } from './brand-lobster'

/** Shown for a moment while the app reads its settings; the language is not known yet, so it has no text. */
export function Splash() {
  return (
    <div role="status" aria-label="OpenClaw Easy" className="window-drag fixed inset-0 flex flex-col items-center justify-center gap-4 bg-page">
      <BrandLobster size={112} />
      <p aria-hidden className="font-display text-2xl font-semibold text-ink">OpenClaw Easy</p>
    </div>
  )
}
