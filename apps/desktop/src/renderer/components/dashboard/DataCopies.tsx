import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Notice } from '../ui/notice';
import { Row, Rows, Section } from '../ui/page';
import type { DataBackup } from '../../../shared/dataBackup';

/** Copies of the data that the app saved before an update, and the way back to one. */
export function DataCopies() {
  const { t, i18n } = useTranslation();
  const [copies, setCopies] = useState<DataBackup[]>([]);
  const [chosen, setChosen] = useState<DataBackup | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.electronAPI?.listDataBackups?.().then(setCopies).catch(() => {});
  }, []);

  if (copies.length === 0) return null;

  const dateOf = (copy: DataBackup) =>
    new Date(copy.createdAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  const restore = async () => {
    if (!chosen) return;
    setRestoring(true);
    setError(null);
    // The app restarts when this works, so there is only a failure to show.
    const result = await window.electronAPI.restoreDataBackup(chosen.id).catch(() => ({ problem: 'failed' as const }));
    if (result?.problem) {
      setRestoring(false);
      setError(t(result.problem === 'inUse' ? 'dataCopies.inUse' : 'dataCopies.failed'));
    }
  };

  return (
    <Section title={t('dataCopies.title')} text={t('dataCopies.description')}>
      <Rows>
        {copies.map((copy) => (
          <Row
            key={copy.id}
            title={dateOf(copy)}
            text={`OpenClaw ${copy.version}`}
            actions={<Button onClick={() => { setError(null); setChosen(copy); }}>{t('dataCopies.restore')}</Button>}
          />
        ))}
      </Rows>

      <Dialog
        open={chosen !== null}
        onClose={() => setChosen(null)}
        dismissable={!restoring}
        title={t('dataCopies.confirmTitle', { date: chosen ? dateOf(chosen) : '' })}
        text={t('dataCopies.confirmBody')}
        actions={
          <>
            <Button disabled={restoring} onClick={() => setChosen(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" busy={restoring} onClick={restore}>{t(restoring ? 'dataCopies.restoring' : 'dataCopies.restore')}</Button>
          </>
        }
      >
        {error && <Notice tone="bad">{error}</Notice>}
      </Dialog>
    </Section>
  );
}
