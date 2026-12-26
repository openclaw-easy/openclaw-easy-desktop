import { useState } from 'react'
import { FileArchive, Play, Stethoscope, Wrench } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DoctorReport, RepairResult } from '../../../../shared/doctor'
import { useAssistant } from '../../../contexts/AssistantContext'
import { sentences } from '../../../lib/sentences'
import { Button } from '../../ui/button'
import { More } from '../../ui/disclosure'
import { Notice, ToneIcon, type Tone } from '../../ui/notice'
import { Page, Row, Rows } from '../../ui/page'
import { Empty } from '../../ui/states'
import { doctorAnswer, type DoctorAnswer } from '../doctorAnswer'
import { startupMessage } from '../startupMessage'

const LAST_RUN_KEY = 'doctorLastRun'
const REPAIR_TONES: Record<RepairResult, Tone> = { repaired: 'ok', failed: 'bad', inUse: 'warn' }

export function DoctorSection() {
  const { t, i18n } = useTranslation()
  const { status, start } = useAssistant()
  const [busy, setBusy] = useState<'checking' | 'repairing' | null>(null)
  const [report, setReport] = useState<DoctorReport | null>(null)
  const [repairResult, setRepairResult] = useState<RepairResult | null>(null)
  const [supportFile, setSupportFile] = useState<'creating' | 'failed' | null>(null)
  const [lastRun, setLastRun] = useState(() => localStorage.getItem(LAST_RUN_KEY))

  const check = async () => {
    setBusy('checking')
    try {
      setReport(await window.electronAPI.runDoctor())
    } catch (error) {
      setReport({ findings: [], error: String(error) })
    }
    const now = new Date().toISOString()
    localStorage.setItem(LAST_RUN_KEY, now)
    setLastRun(now)
    setBusy(null)
  }

  const repair = async () => {
    setBusy('repairing')
    setRepairResult(await window.electronAPI.repairOpenClaw().catch(() => 'failed' as const))
    await check()
  }

  const createSupportFile = async () => {
    setSupportFile('creating')
    setSupportFile(await window.electronAPI.createSupportFile().then(() => null, () => 'failed' as const))
  }

  const problems = report?.findings.filter(({ severity }) => severity === 'error') ?? []
  const hints = report?.findings.filter(({ severity }) => severity === 'warning') ?? []
  const answer = doctorAnswer(report, status, repairResult)
  const startup = startupMessage(status)
  const repaired = repairResult === 'repaired'
  /** What the page is for; the hints may name the cause. */
  const wrong = answer === 'problems' || answer === 'problemsLeft' || answer === 'startFailed' || answer === 'checkFailed'
  const say = (...keys: string[]) => sentences(i18n.language, ...keys.map((key) => t(key)))

  const answers: Record<DoctorAnswer, { tone?: Tone; title: string; text: string }> = {
    idle: { title: t('doctor.idleTitle'), text: t('doctor.idleText') },
    checkFailed: { tone: 'bad', title: t('doctor.checkFailed'), text: t(repaired ? 'doctor.askHelp' : 'doctor.repairNote') },
    problems: { tone: 'bad', title: t('doctor.needsRepair', { count: problems.length }), text: t('doctor.repairNote') },
    problemsLeft: { tone: 'bad', title: t('doctor.left', { count: problems.length }), text: say('doctor.leftText', 'doctor.askHelp') },
    startFailed: {
      tone: 'bad',
      title: t('startup.crashed'),
      text: say(
        startup?.key === 'startup.setupFailed' ? startup.key : 'doctor.noCause',
        repaired ? 'doctor.askHelp' : 'doctor.repairNote',
      ),
    },
    starting: { title: t('home.startingTitle'), text: t(startup?.tone === 'progress' ? startup.key : 'home.startingText') },
    off: { title: t('doctor.noProblems'), text: t('doctor.off') },
    safetyUnchecked: { tone: 'warn', title: t('doctor.noProblemsSoFar'), text: t('doctor.safetyUnchecked') },
    noProblems: { tone: 'ok', title: t('doctor.noProblems'), text: t('doctor.noProblemsText') },
  }
  const shown =
    busy === 'repairing' ? { title: t('doctor.repairingTitle'), text: t('doctor.repairing') }
    : busy === 'checking' ? { title: t('doctor.checking'), text: t('doctor.checkingText') }
    : answers[answer]

  const repairButton = (variant: 'primary' | 'secondary') => (
    <Button variant={variant} icon={Wrench} busy={busy === 'repairing'} disabled={busy !== null} onClick={repair}>{t('doctor.repair')}</Button>
  )

  return (
    <Page title={t('nav.doctor')} subtitle={t('doctor.subtitle')}>
      {repairResult && !busy && answer !== 'problemsLeft' && (
        <Notice tone={REPAIR_TONES[repairResult]}>{t(`doctor.repairResult.${repairResult}`)}</Notice>
      )}

      {/* The end-to-end tests read the report here: the chat next to it may hold old error texts. */}
      <div data-testid="doctor-output" className="space-y-5">
        <div role="status">
          <Empty
            className="mx-0 max-w-2xl py-2"
            title={
              <span className="flex items-start gap-2">
                {shown.tone && <ToneIcon tone={shown.tone} className="mt-[5px]" />}
                {shown.title}
              </span>
            }
            text={shown.text}
            action={
              <>
                {wrong && repairButton(repaired ? 'secondary' : 'primary')}
                {(answer === 'off' || answer === 'startFailed') && (
                  <Button variant={answer === 'off' ? 'primary' : 'secondary'} icon={Play} disabled={busy !== null} onClick={() => void start()}>
                    {t('home.start')}
                  </Button>
                )}
                <Button
                  variant={answer === 'idle' || answer === 'safetyUnchecked' ? 'primary' : 'secondary'}
                  icon={Stethoscope}
                  busy={busy === 'checking'}
                  disabled={busy !== null}
                  onClick={() => {
                    setRepairResult(null)
                    void check()
                  }}
                >
                  {t('doctor.check')}
                </Button>
                {lastRun && !busy && (
                  <span className="self-center text-sm text-soft">
                    {t('doctor.lastRun', { time: new Date(lastRun).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }) })}
                  </span>
                )}
              </>
            }
          />
        </div>

        {problems.length > 0 && <Findings findings={problems} tone="bad" />}
        {report?.safetyUnchecked && !busy && answer !== 'safetyUnchecked' && <Notice tone="warn">{t('doctor.safetyUnchecked')}</Notice>}

        {hints.length > 0 && (
          <More key={String(wrong)} open={wrong} summary={t('doctor.hints', { total: hints.length })}>
            <p className="max-w-[75ch] text-soft">{t('doctor.hintsText')}</p>
            <Findings findings={hints} tone="warn" />
            {!wrong && (
              <div className="flex items-center gap-4">
                {repairButton('secondary')}
                <p className="text-soft">{t('doctor.repairNote')}</p>
              </div>
            )}
          </More>
        )}
      </div>

      <div className="space-y-2.5">
        <Rows>
          <Row
            icon={FileArchive}
            title={t('doctor.helpTitle')}
            text={t('doctor.supportFileNote')}
            actions={
              <Button busy={supportFile === 'creating'} onClick={createSupportFile}>{t('doctor.supportFile')}</Button>
            }
          />
        </Rows>
        {supportFile === 'failed' && <Notice tone="bad">{t('doctor.supportFileFailed')}</Notice>}
      </div>
    </Page>
  )
}

function Findings({ findings, tone }: { findings: DoctorReport['findings']; tone: Tone }) {
  return (
    <Rows>
      {findings.map(({ message, fixHint }, index) => (
        <li key={index} className="flex items-start gap-3 px-5 py-3.5 text-sm">
          <ToneIcon tone={tone} className="mt-px" />
          <div className="min-w-0 select-text break-words">
            <p className="whitespace-pre-line text-ink">{message}</p>
            {fixHint && <p className="mt-1 text-soft">{fixHint}</p>}
          </div>
        </li>
      ))}
    </Rows>
  )
}
