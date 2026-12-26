import { useCallback, useEffect, useState } from 'react'
import type { AppProviderConfig } from '../../shared/appConfig'

/** The app's own settings, and the models that are installed on this computer. */
export function useAppConfig() {
  const [config, setConfig] = useState<AppProviderConfig | null>(null)
  const [localModels, setLocalModels] = useState<string[]>([])

  const reload = useCallback(async () => {
    // Fails while Ollama is not running, and then there are none to offer.
    void window.electronAPI
      .getInstalledModels()
      .then((models) => setLocalModels(models.map(({ id }) => id)))
      .catch(() => undefined)
    setConfig((await window.electronAPI.getConfig()) ?? {})
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  return { config, localModels, reload }
}
