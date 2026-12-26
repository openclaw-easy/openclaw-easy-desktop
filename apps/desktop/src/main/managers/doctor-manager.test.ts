import { describe, expect, it } from 'vitest'
import { DoctorManager } from './doctor-manager'

const clean = { doctor: '{"ok":true,"findings":[]}', security: '{"findings":[]}' }

/** Answers by the first word of the command; an Error is thrown. */
const doctorWith = (answers: Record<string, string | null | Error>) => {
  const commands: string[] = []
  const executor = {
    executeCommand: async (args: string[]) => {
      commands.push(args.join(' '))
      const answer = ({ ...clean, ...answers } as typeof answers)[args[0]]
      if (answer instanceof Error) throw answer
      return answer ?? null
    },
  }
  return { doctor: new DoctorManager(executor as any), commands }
}

describe('DoctorManager', () => {
  it('uses the checks that cannot change anything', async () => {
    const { doctor, commands } = doctorWith({})
    expect(await doctor.check()).toEqual({ findings: [] })
    expect(commands).toEqual(['doctor --json', 'security audit --json'])
  })

  it('lists problems before warnings and leaves out remarks', async () => {
    const { doctor } = doctorWith({
      doctor: JSON.stringify({
        findings: [
          { severity: 'warning', message: 'Old relay', fixHint: 'Update it' },
          { severity: 'info', message: 'By the way' },
          { severity: 'error', message: 'No model' },
        ],
      }),
    })
    expect((await doctor.check()).findings).toEqual([
      { severity: 'error', message: 'No model', fixHint: undefined },
      { severity: 'warning', message: 'Old relay', fixHint: 'Update it' },
    ])
  })

  it('adds only the serious findings of the safety check', async () => {
    const { doctor } = doctorWith({
      security: JSON.stringify({
        findings: [
          { severity: 'warn', title: 'Proxy headers' },
          { severity: 'critical', title: 'Anyone can write to the bot', detail: 'long', remediation: 'Limit it' },
        ],
      }),
    })
    expect((await doctor.check()).findings).toEqual([{ severity: 'error', message: 'Anyone can write to the bot', fixHint: 'Limit it' }])
  })

  it('never calls a check that did not run a clean one', async () => {
    for (const answer of [null, 'not json', '{"ok":false}', new Error('timed out')]) {
      expect((await doctorWith({ doctor: answer }).doctor.check()).error, String(answer)).toBeTruthy()
    }
  })

  it('still reports the health when the safety check fails, and says that safety was not checked', async () => {
    for (const security of [null, 'not json', '{"ok":false}', new Error('timed out')]) {
      const { doctor } = doctorWith({ security, doctor: '{"findings":[{"severity":"error","message":"No model"}]}' })
      expect(await doctor.check(), String(security)).toEqual({
        findings: [{ severity: 'error', message: 'No model', fixHint: undefined }],
        safetyUnchecked: true,
      })
    }
  })

  it('says where the support file is, or that there is none', async () => {
    expect(await doctorWith({ gateway: '{"path":"/tmp/a.zip"}' }).doctor.createSupportFile('/tmp/a.zip')).toBe('/tmp/a.zip')
    await expect(doctorWith({ gateway: '{}' }).doctor.createSupportFile('/tmp/a.zip')).rejects.toThrow()
  })
})
