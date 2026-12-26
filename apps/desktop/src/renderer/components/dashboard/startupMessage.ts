import type { AppStatus } from '../../hooks/useAppBridge';

export interface StartupMessage {
  key: string;
  tone: 'progress' | 'error';
  /** `retry` renames the Launch button; `doctor` adds a link to the page that can help. */
  action?: 'retry' | 'doctor';
}

/** What the start screen says while the assistant is getting ready, or why it is not. */
export function startupMessage({ status, stage, problem, setup }: AppStatus): StartupMessage | null {
  if (setup === 'postponed' || setup === 'wentBack') return { key: `startup.${setup}`, tone: 'error' };
  if (status === 'running') return null;
  if (setup === 'installing' || setup === 'backingUp') return { key: `startup.${setup}`, tone: 'progress' };
  if (status === 'starting') return stage ? { key: `startup.${stage}`, tone: 'progress' } : null;
  if (setup === 'failed' || problem === 'setup') return { key: 'startup.setupFailed', tone: 'error', action: 'retry' };
  if (problem === 'settings') return { key: 'startup.settingsFailed', tone: 'error', action: 'doctor' };
  if (problem === 'crashed') return { key: 'startup.crashed', tone: 'error', action: 'retry' };
  return null;
}
