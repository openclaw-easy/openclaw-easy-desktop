import { useState, useEffect } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '../../i18n';
import { isMac } from '../../lib/platform';
import { useThemeStore } from '../../stores/themeStore';
import { Button } from '../ui/button';
import { Segmented, Switch } from '../ui/choice';
import { Select } from '../ui/field';
import { Page, Row, Rows, Section } from '../ui/page';
import { DataCopies } from './DataCopies';

const SWITCHES = [
  { key: 'startOnBoot', name: 'settings.startOnBoot', text: 'settings.startOnBootDesc' },
  { key: 'minimizeToTray', name: 'settings.minimizeToTray', text: isMac ? 'settings.minimizeToTrayMac' : 'settings.minimizeToTrayWindows' },
  { key: 'autoUpdate', name: 'settings.autoUpdate', text: 'settings.autoUpdateDesc' },
] as const;

export function SettingsContent() {
  const { t, i18n } = useTranslation();
  const themeMode = useThemeStore((s) => s.mode);
  const setThemeMode = useThemeStore((s) => s.setMode);
  const [settings, setSettings] = useState({
    startOnBoot: false,
    minimizeToTray: true,
    autoUpdate: true,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [checkResult, setCheckResult] = useState<{ hasUpdate: boolean; failed?: boolean; needsNewerSystem?: boolean; latestVersion?: string; downloads?: Record<string, string> } | null>(null);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const loadedSettings = await window.electronAPI?.getSettings?.();
        if (loadedSettings) {
          setSettings(loadedSettings);
        }
      } catch (error) {
        console.error('Failed to load settings:', error);
      } finally {
        setIsLoading(false);
      }
    };
    loadSettings();
  }, []);

  useEffect(() => {
    window.electronAPI?.getAppVersion?.().then((v) => {
      if (v) setCurrentVersion(v)
    }).catch(() => {})
  }, []);

  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true)
    setCheckResult(null)
    try {
      const result = await window.electronAPI?.checkForUpdates?.()
      if (result) {
        setCheckResult({ hasUpdate: result.hasUpdate, failed: result.failed, needsNewerSystem: result.needsNewerSystem, latestVersion: result.latestVersion, downloads: result.downloads as any })
      }
    } catch {
      setCheckResult({ hasUpdate: false, failed: true })
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleSettingChange = async (key: string, value: boolean) => {
    setSettings(prev => ({ ...prev, [key]: value }));

    try {
      switch (key) {
        case 'startOnBoot':
          await window.electronAPI?.setStartOnBoot?.(value);
          break;
        case 'minimizeToTray':
          await window.electronAPI?.setMinimizeToTray?.(value);
          break;
        case 'autoUpdate':
          await window.electronAPI?.updateSettings?.({ autoUpdate: value });
          break;
      }
      console.log(`[Settings] ${key} set to ${value}`);
    } catch (error) {
      console.error(`Failed to update ${key}:`, error);
      setSettings(prev => ({ ...prev, [key]: !value }));
    }
  };

  const handleLanguageChange = async (langCode: string) => {
    await i18n.changeLanguage(langCode);
    try {
      await window.electronAPI?.setLanguage?.(langCode);
      console.log(`[Settings] Language set to ${langCode}`);
    } catch (error) {
      console.error('Failed to persist language:', error);
    }
  };

  const downloadUpdate = async (downloads: Record<string, string>) => {
    let url = downloads['win-x64']
    try {
      const sysInfo = await window.electronAPI?.getSystemInfo?.()
      if (sysInfo?.platform === 'darwin') url = downloads[sysInfo.arch === 'arm64' ? 'mac-arm64' : 'mac-x64']
      else if (sysInfo?.platform === 'linux') url = downloads['linux-x64']
    } catch {
      if (isMac) url = downloads['mac-x64']
    }
    void window.electronAPI?.openExternal?.(url)
  }

  const updateText =
    checkResult &&
    (checkResult.failed
      ? t('settings.updateCheckFailed')
      : checkResult.hasUpdate
        ? t('settings.updateAvailable', { version: checkResult.latestVersion })
        : checkResult.needsNewerSystem
          ? t('settings.updateNeedsNewerSystem', { version: checkResult.latestVersion })
          : t('settings.upToDate'));

  return (
    <Page title={t('nav.appSettings')} subtitle={t('settings.subtitle')}>
      <Section title={t('settings.application')}>
        <Rows>
          <Row
            title={t('settings.language')}
            actions={
              <Select aria-label={t('settings.language')} className="w-44" value={i18n.language} onChange={(e) => void handleLanguageChange(e.target.value)}>
                {SUPPORTED_LANGUAGES.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
              </Select>
            }
          />
          <Row
            title={t('settings.appearance')}
            actions={
              <Segmented
                label={t('settings.appearance')}
                value={themeMode}
                onChange={(mode) => void setThemeMode(mode)}
                options={[
                  { value: 'system', label: t('settings.themeSystem'), icon: Monitor },
                  { value: 'light', label: t('settings.themeLight'), icon: Sun },
                  { value: 'dark', label: t('settings.themeDark'), icon: Moon },
                ]}
              />
            }
          />
          {SWITCHES.map(({ key, name, text }) => (
            <Row
              key={key}
              title={t(name)}
              text={<span className="block max-w-[64ch]">{t(text)}</span>}
              actions={<Switch label={t(name)} checked={settings[key]} disabled={isLoading} onChange={(on) => void handleSettingChange(key, on)} />}
            />
          ))}
        </Rows>
      </Section>

      <Section title={t('settings.appVersion')}>
        <Rows>
          <Row
            title={`OpenClaw Easy ${currentVersion}`}
            text={updateText && <span role="status" className={checkResult.failed || checkResult.hasUpdate || checkResult.needsNewerSystem ? 'text-warn' : 'text-ok'}>{updateText}</span>}
            actions={
              <>
                {/* An installed app offers the update in the banner instead, see useAppUpdater. */}
                {checkResult?.hasUpdate && Object.keys(checkResult.downloads ?? {}).length > 0 && (
                  <Button onClick={() => void downloadUpdate(checkResult.downloads!)}>{t('settings.download')}</Button>
                )}
                <Button busy={checkingUpdate} onClick={handleCheckForUpdates}>{t(checkingUpdate ? 'settings.checking' : 'settings.checkForUpdates')}</Button>
              </>
            }
          />
        </Rows>
      </Section>

      <DataCopies />
    </Page>
  );
}
