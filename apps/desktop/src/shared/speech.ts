/** Why spoken words did not become text. */
export type SpeechProblem = 'not-set-up' | 'key-refused' | 'not-enabled' | 'unreachable' | 'failed'

export type SpeechResult = { transcript: string } | { problem: SpeechProblem; detail?: string }
