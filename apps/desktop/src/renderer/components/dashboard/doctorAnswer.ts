import type { DoctorReport, RepairResult } from '../../../shared/doctor'
import type { AppStatus } from '../../hooks/useAppBridge'

export type DoctorAnswer =
  | 'idle'
  | 'checkFailed'
  | 'problems'
  | 'problemsLeft'
  | 'startFailed'
  | 'starting'
  | 'off'
  | 'safetyUnchecked'
  | 'noProblems'

/**
 * The one answer of the Doctor page. A report without errors is not enough for good
 * news: OpenClaw lists even a Gateway that ended unexpectedly only as a warning.
 */
export function doctorAnswer(report: DoctorReport | null, status: AppStatus, repairResult: RepairResult | null = null): DoctorAnswer {
  if (!report) return 'idle'
  if (report.error) return 'checkFailed'
  if (report.findings.some(({ severity }) => severity === 'error')) return repairResult === 'repaired' ? 'problemsLeft' : 'problems'
  if (status.isRunning) return report.safetyUnchecked ? 'safetyUnchecked' : 'noProblems'
  if (status.status === 'starting') return 'starting'
  return status.problem || status.status === 'error' || status.setup === 'failed' ? 'startFailed' : 'off'
}
