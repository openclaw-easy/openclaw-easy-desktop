import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import type { LANGUAGE_CODES } from '../../shared/languages'
import en from './locales/en.json'
import es from './locales/es.json'
import pt from './locales/pt.json'
import zh from './locales/zh.json'
import de from './locales/de.json'
import ja from './locales/ja.json'

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Espa\u00f1ol' },
  { code: 'pt', label: 'Portugu\u00eas' },
  { code: 'zh', label: '\u4E2D\u6587' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ja', label: '\u65E5\u672C\u8A9E' },
] as const satisfies ReadonlyArray<{ code: (typeof LANGUAGE_CODES)[number]; label: string }>

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    es: { translation: es },
    pt: { translation: pt },
    zh: { translation: zh },
    de: { translation: de },
    ja: { translation: ja },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
})

export default i18n
