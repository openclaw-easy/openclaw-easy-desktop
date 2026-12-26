/** Puts sentences one after another; Chinese and Japanese have no space between them. */
export function sentences(language: string, ...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(/^(ja|zh)/.test(language) ? '' : ' ')
}
