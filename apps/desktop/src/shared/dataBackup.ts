/** A copy of the OpenClaw data that was saved before an update. */
export interface DataBackup {
  /** File name, which is all the window needs to know to ask for it back. */
  id: string
  /** The OpenClaw version that wrote the data. */
  version: string
  createdAt: string
}

/** `inUse`: a Gateway that this app does not manage still works with the data. */
export type RestoreProblem = 'inUse' | 'failed'
