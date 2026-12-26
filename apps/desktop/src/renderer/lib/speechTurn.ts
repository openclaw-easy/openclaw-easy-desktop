/** Root mean square of the sound from which on it counts as speech. */
const SPEECH_LEVEL = 0.01
const PAUSE_MS = 1_500
const WAIT_FOR_SPEECH_MS = 10_000
const LONGEST_MS = 120_000

/** Decides when a spoken message is over. */
export class SpeechTurn {
  private lastHeardAt: number | null = null

  constructor(private readonly startedAt: number) {}

  get heard(): boolean {
    return this.lastHeardAt !== null
  }

  next(now: number, loudness: number): 'listening' | 'done' {
    if (loudness >= SPEECH_LEVEL) this.lastHeardAt = now
    if (now - this.startedAt >= LONGEST_MS) return 'done'
    const quietFor = now - (this.lastHeardAt ?? this.startedAt)
    return quietFor >= (this.heard ? PAUSE_MS : WAIT_FOR_SPEECH_MS) ? 'done' : 'listening'
  }
}
