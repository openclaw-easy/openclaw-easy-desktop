export interface DoctorFinding {
  severity: 'error' | 'warning'
  message: string
  fixHint?: string
}

export interface DoctorReport {
  /** Errors first. */
  findings: DoctorFinding[]
  /** Set when the check itself could not run. */
  error?: string
  /** Set when only the safety check could not run. */
  safetyUnchecked?: boolean
}

/** `inUse`: another program runs the assistant, with an OpenClaw that this app does not have. */
export type RepairResult = 'repaired' | 'failed' | 'inUse'
