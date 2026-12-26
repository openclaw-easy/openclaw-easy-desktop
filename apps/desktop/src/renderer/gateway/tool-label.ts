const LABELS: Array<[RegExp, string]> = [
  [/^web_search$/, 'webSearch'],
  [/^web_fetch$/, 'webPage'],
  [/^browser/, 'browser'],
  [/^(read|write|edit|apply_patch|pdf)$/, 'files'],
  [/^(exec|process|bash|terminal)$/, 'commands'],
  [/^memory_/, 'memory'],
  [/^(cron|automations)$/, 'automations'],
  [/^(image|image_generate|view_image|canvas)$/, 'pictures'],
  [/^message$/, 'messages'],
  [/^sessions?(_|$)|^conversation/, 'conversations'],
  [/^skills?(_|$)/, 'skills'],
]

/** Everyday name for a tool. Tools we do not know keep their own name, made readable. */
export function toolLabel(name: string, t: (key: string) => string): string {
  const known = LABELS.find(([pattern]) => pattern.test(name))
  return known ? t(`chat.tools.${known[1]}`) : name.replace(/_+/g, ' ').trim()
}

export function toolLabels(names: string[], t: (key: string) => string): string {
  return [...new Set(names.map((name) => toolLabel(name, t)))].join(', ')
}
