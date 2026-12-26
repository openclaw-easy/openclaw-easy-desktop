import { describe, expect, it } from 'vitest';
import { startupMessage } from './startupMessage';
import en from '../../i18n/locales/en.json';

const offline = { isRunning: false, status: 'stopped' } as const;

describe('startupMessage', () => {
  it('says nothing about an assistant that is simply off, starting or running', () => {
    expect(startupMessage(offline)).toBeNull();
    expect(startupMessage({ isRunning: false, status: 'starting' })).toBeNull();
    expect(startupMessage({ isRunning: true, status: 'running', setup: 'ready' })).toBeNull();
  });

  it('shows the first setup even before anyone pressed Launch', () => {
    expect(startupMessage({ ...offline, setup: 'installing' })).toMatchObject({ key: 'startup.installing', tone: 'progress' });
  });

  it('offers to try again when the setup failed, and stops saying so during the next try', () => {
    expect(startupMessage({ ...offline, setup: 'failed' })).toMatchObject({ key: 'startup.setupFailed', action: 'retry' });
    expect(startupMessage({ isRunning: false, status: 'starting', setup: 'installing' })).toMatchObject({ tone: 'progress' });
  });

  it('sends people to the health check when trying again cannot help', () => {
    expect(startupMessage({ isRunning: false, status: 'error', problem: 'settings' })).toMatchObject({ action: 'doctor' });
  });

  it.each(['postponed', 'wentBack'] as const)('says why the earlier version runs: %s', (setup) => {
    expect(startupMessage({ isRunning: true, status: 'running', setup })).toMatchObject({ key: `startup.${setup}`, tone: 'error' });
  });

  it('has a text for every message', () => {
    const states = [
      { setup: 'installing' }, { setup: 'backingUp' }, { setup: 'postponed' }, { setup: 'wentBack' }, { setup: 'failed' },
      { status: 'starting', stage: 'updatingData' }, { status: 'starting', stage: 'restarting' }, { status: 'starting', stage: 'goingBack' },
      { status: 'error', problem: 'setup' }, { status: 'error', problem: 'settings' }, { status: 'error', problem: 'crashed' },
    ] as const;
    for (const state of states) {
      const key = startupMessage({ ...offline, ...state })?.key.split('.')[1];
      expect((en as any).startup[key!], key).toBeTruthy();
    }
  });
});
