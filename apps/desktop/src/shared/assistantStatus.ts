/** What the assistant is doing, as main reports it and the start screen shows it. */

export type AssistantStatus = 'stopped' | 'starting' | 'running' | 'error'

/**
 * Why a start takes longer than a moment. Absent while nothing unusual happens.
 * `finishing`: it was cancelled, but an update of the data is completed first.
 * `goingBack`: a new version does not start, so the earlier one and its data are put back.
 */
export type StartStage = 'updatingData' | 'restarting' | 'finishing' | 'goingBack'

/** Why the last start failed. `settings` needs a repair, so trying again will not help. */
export type StartProblem = 'setup' | 'settings' | 'crashed'

export interface AssistantStatusEvent {
  status: AssistantStatus
  stage?: StartStage
  problem?: StartProblem
  timestamp: string
}

/**
 * The bundled OpenClaw: unpacked once after installing or updating the app.
 * `postponed`: the update did not work, so the assistant runs its earlier version.
 * `wentBack`: the new version did not start, so the earlier one and its data are back.
 */
export type SetupState = 'idle' | 'installing' | 'backingUp' | 'ready' | 'postponed' | 'wentBack' | 'failed'
