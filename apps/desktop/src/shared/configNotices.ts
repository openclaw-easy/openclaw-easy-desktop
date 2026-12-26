/**
 * Things the app must tell the user about their OpenClaw settings. The main
 * process keeps them until the user dismisses them or the cause is gone; the
 * dashboard shows `configNotices.<id>` with `params`.
 */
export interface ConfigNotice {
  id: 'configUnreadable' | 'configSplitFile' | 'modelRestored' | 'modelRetired'
  params: Record<string, string>
}
