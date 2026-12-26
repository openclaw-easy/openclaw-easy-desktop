import { useCallback, useEffect, useState } from 'react';
import type { AssistantStatus, AssistantStatusEvent, SetupState, StartProblem, StartStage } from '../../shared/assistantStatus';

export interface AppStatus {
  isRunning: boolean;
  /** Absent only until the first answer from the main process. */
  status?: AssistantStatus;
  stage?: StartStage;
  problem?: StartProblem;
  setup?: SetupState;
  port?: number;
  pid?: number | null;
  gatewayMode?: 'external' | 'system' | 'bundled';
  uptime?: number;
  version?: string;
}

export function useAppBridge() {
  const [status, setStatus] = useState<AppStatus>({ isRunning: false });
  const [logs, setLogs] = useState<string[]>([]);
  const [isPollingEnabled, setIsPollingEnabled] = useState(true);

  useEffect(() => {
    // Check initial status
    window.electronAPI.getStatus().then(setStatus);

    // Load initial logs
    const loadLogs = async () => {
      try {
        if (window.electronAPI.getOpenClawLogs) {
          const initialLogs = await window.electronAPI.getOpenClawLogs();
          if (Array.isArray(initialLogs)) {
            setLogs(initialLogs.slice(-100));
          }
        }
      } catch (error) {
        console.error('Failed to load initial logs:', error);
      }
    };
    loadLogs();

    // Events carry every change; the poll updates the uptime and covers a missed event.
    const statusInterval = setInterval(async () => {
      try {
        setStatus(await window.electronAPI.getStatus());
      } catch (error) {
        console.error('Failed to get status:', error);
      }
    }, 15000);

    // Only poll for logs if real-time updates aren't working
    const logInterval = setInterval(async () => {
      if (!isPollingEnabled) {return;}

      try {
        if (window.electronAPI.getOpenClawLogs) {
          const newLogs = await window.electronAPI.getOpenClawLogs();
          if (Array.isArray(newLogs)) {
            setLogs(prev => {
              const hasSignificantChange = newLogs.length !== prev.length ||
                (newLogs.length > 0 && prev.length > 0 &&
                 newLogs[newLogs.length - 1] !== prev[prev.length - 1]);

              if (hasSignificantChange) {
                return newLogs.slice(-100);
              }
              return prev;
            });
          }
        }
      } catch (error) {
        console.error('Failed to get logs:', error);
      }
    }, 10000);

    const unsubscribeStatus = window.electronAPI.onStatusUpdate(({ status, stage, problem }: AssistantStatusEvent) => {
      setStatus((prev) => ({ ...prev, isRunning: status === 'running', status, stage, problem }));
      // The event does not name the port and the process of the new Gateway.
      if (status === 'running') void window.electronAPI.getStatus().then(setStatus);
    });

    const unsubscribeSetup = window.electronAPI.onSetupState((setup) => setStatus((prev) => ({ ...prev, setup })));

    // Subscribe to log updates - disable polling when real-time works
    const unsubscribeLogs = window.electronAPI.onLogUpdate((log) => {
      setIsPollingEnabled(false);
      setLogs((prev) => [...prev, log].slice(-100));
    });

    return () => {
      clearInterval(statusInterval);
      clearInterval(logInterval);
      unsubscribeStatus();
      unsubscribeSetup();
      unsubscribeLogs();
    };
  }, [isPollingEnabled]);

  const startOpenClaw = useCallback(async () => {
    try {
      await window.electronAPI.startOpenClaw();
    } catch (error) {
      console.error('Failed to start OpenClaw:', error);
    }
  }, []);

  const stopOpenClaw = useCallback(async () => {
    try {
      await window.electronAPI.stopOpenClaw();
    } catch (error) {
      console.error('Failed to stop OpenClaw:', error);
    }
  }, []);

  return { status, logs, startOpenClaw, stopOpenClaw };
}
