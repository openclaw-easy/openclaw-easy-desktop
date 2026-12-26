import { describe, expect, it } from 'vitest'
import type { DoctorReport } from '../../../shared/doctor'
import type { AppStatus } from '../../hooks/useAppBridge'
import { doctorAnswer } from './doctorAnswer'

const running: AppStatus = { isRunning: true, status: 'running' }
const off: AppStatus = { isRunning: false, status: 'stopped' }
const crashed: AppStatus = { isRunning: false, status: 'stopped', problem: 'crashed' }
const hints: DoctorReport = { findings: [{ severity: 'warning', message: 'Gateway ended unexpectedly' }] }
const problems: DoctorReport = { findings: [{ severity: 'error', message: 'Unknown setting' }, ...hints.findings] }
const checkFailed: DoctorReport = { findings: [], error: 'spawn failed' }

describe('doctorAnswer', () => {
  it('waits for the first check, whatever the assistant does', () => {
    expect(doctorAnswer(null, running)).toBe('idle')
    expect(doctorAnswer(null, crashed)).toBe('idle')
  })

  it('names problems first, also while the assistant runs', () => {
    expect(doctorAnswer(problems, running)).toBe('problems')
    expect(doctorAnswer(problems, crashed)).toBe('problems')
    expect(doctorAnswer(problems, off)).toBe('problems')
  })

  it('does not offer the same repair again when problems are left after it', () => {
    expect(doctorAnswer(problems, running, 'repaired')).toBe('problemsLeft')
    expect(doctorAnswer(problems, running, 'failed')).toBe('problems')
    expect(doctorAnswer(problems, running, 'inUse')).toBe('problems')
  })

  it('never calls a failed start fine, although OpenClaw reports it only as a hint', () => {
    expect(doctorAnswer(hints, crashed)).toBe('startFailed')
    expect(doctorAnswer({ findings: [] }, { ...off, problem: 'settings' })).toBe('startFailed')
    expect(doctorAnswer(hints, { ...off, setup: 'failed' })).toBe('startFailed')
    expect(doctorAnswer(hints, { ...off, status: 'error' })).toBe('startFailed')
    expect(doctorAnswer(hints, crashed, 'repaired')).toBe('startFailed')
  })

  it('sees a failed start behind the message about an earlier version', () => {
    expect(doctorAnswer(hints, { ...crashed, setup: 'wentBack' })).toBe('startFailed')
    expect(doctorAnswer(hints, { ...off, setup: 'postponed' })).toBe('off')
    expect(doctorAnswer(hints, { ...running, setup: 'postponed' })).toBe('noProblems')
  })

  it('tells an assistant that is off or starting from one that runs', () => {
    expect(doctorAnswer(hints, off)).toBe('off')
    expect(doctorAnswer(hints, { isRunning: false, status: 'starting' })).toBe('starting')
    expect(doctorAnswer(hints, running)).toBe('noProblems')
    expect(doctorAnswer({ findings: [] }, running, 'repaired')).toBe('noProblems')
  })

  it('gives no good news without the safety check', () => {
    expect(doctorAnswer({ ...hints, safetyUnchecked: true }, running)).toBe('safetyUnchecked')
    expect(doctorAnswer({ ...hints, safetyUnchecked: true }, running, 'repaired')).toBe('safetyUnchecked')
  })

  it('names what is known to be wrong before the missing safety check', () => {
    expect(doctorAnswer({ ...problems, safetyUnchecked: true }, running)).toBe('problems')
    expect(doctorAnswer({ ...hints, safetyUnchecked: true }, crashed)).toBe('startFailed')
    expect(doctorAnswer({ ...hints, safetyUnchecked: true }, off)).toBe('off')
  })

  it('says that the check failed, also after a repair', () => {
    expect(doctorAnswer(checkFailed, running)).toBe('checkFailed')
    expect(doctorAnswer(checkFailed, crashed)).toBe('checkFailed')
    expect(doctorAnswer(checkFailed, running, 'repaired')).toBe('checkFailed')
  })
})
