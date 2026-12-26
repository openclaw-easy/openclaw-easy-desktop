import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { OpenclawEasyDashboard } from './components/dashboard/OpenclawEasyDashboard';
import { ToastProvider } from './contexts/ToastContext';
import { WhatsNewModal } from './components/WhatsNewModal';
import { Splash } from './components/ui/splash';
import { useThemeStore } from './stores/themeStore';

export function App() {
  const { i18n } = useTranslation();
  const [isLoading, setIsLoading] = useState(true);
  const loadTheme = useThemeStore((s) => s.loadFromSettings);
  const initSystemWatcher = useThemeStore((s) => s.initSystemWatcher);

  // The fonts and line breaks for Chinese and Japanese follow the language of the page.
  useEffect(() => {
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  useEffect(() => {
    const initializeApp = async () => {
      try {
        // Load saved language preference
        const settings = await window.electronAPI?.getSettings?.();
        if (settings?.language) {
          await i18n.changeLanguage(settings.language);
        }

        // Apply persisted theme (default: follow system).
        await loadTheme();
      } catch (error) {
        console.error('Failed to initialize app:', error);
      } finally {
        setIsLoading(false);
      }
    };

    initializeApp();

    // Watch OS-level color-scheme changes so `mode: 'system'` stays live.
    const unsubscribe = initSystemWatcher();
    return () => unsubscribe();
  }, [loadTheme, initSystemWatcher, i18n]);

  if (isLoading) {
    return <Splash />;
  }

  return (
    <ToastProvider>
      <OpenclawEasyDashboard />
      <WhatsNewModal />
    </ToastProvider>
  );
}
