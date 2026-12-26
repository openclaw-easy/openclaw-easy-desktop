import type { DoctorFinding, DoctorReport } from '../../shared/doctor'
import type { OpenClawCommandExecutor } from './openclaw-command-executor'

/** The checks load every plugin and can take most of a minute on a busy computer. */
const CHECK_TIMEOUT_MS = 180_000

/**
 * Health and safety check. Both commands only read; every other form of `doctor`, also
 * with `--non-interactive`, may change settings and data.
 */
export class DoctorManager {
  constructor(private readonly executor: Pick<OpenClawCommandExecutor, 'executeCommand'>) {}

  async check(): Promise<DoctorReport> {
    try {
      const [health, unsafe] = await Promise.all([this.checkHealth(), this.checkSafety()])
      const findings = [...health, ...(unsafe ?? [])].sort((a, b) => a.severity.localeCompare(b.severity))
      return unsafe ? { findings } : { findings, safetyUnchecked: true }
    } catch (error: any) {
      console.error('[DoctorManager] The health check failed:', error.message)
      return { findings: [], error: error.message }
    }
  }

  /** A zip for support, without messages and credentials. Works while the Gateway is off. */
  async createSupportFile(file: string): Promise<string> {
    const { path } = await this.runJson(['gateway', 'diagnostics', 'export', '--json', '--output', file])
    if (typeof path !== 'string') throw new Error('OpenClaw did not write a support file')
    return path
  }

  private async checkHealth(): Promise<DoctorFinding[]> {
    const { findings } = await this.runJson(['doctor', '--json'])
    if (!Array.isArray(findings)) throw new Error('OpenClaw returned no report')
    return findings
      .filter(({ severity }) => severity === 'error' || severity === 'warning')
      .map(({ severity, message, fixHint }) => ({ severity, message, fixHint }))
  }

  /** Only what is serious: the rest of the audit is written for operators of servers. Null when it could not run. */
  private async checkSafety(): Promise<DoctorFinding[] | null> {
    try {
      const { findings } = await this.runJson(['security', 'audit', '--json'])
      return findings
        .filter(({ severity }: any) => severity === 'critical')
        .map(({ title, remediation }: any) => ({ severity: 'error', message: title, fixHint: remediation }))
    } catch (error: any) {
      console.warn('[DoctorManager] The safety check failed:', error.message)
      return null
    }
  }

  private async runJson(args: string[]): Promise<any> {
    return JSON.parse((await this.executor.executeCommand(args, CHECK_TIMEOUT_MS)) ?? '')
  }
}
