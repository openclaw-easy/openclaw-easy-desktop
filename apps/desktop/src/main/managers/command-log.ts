/**
 * An OpenClaw command as it may appear in the log file, which people send to support.
 * Values can be bot tokens, keys, phone numbers or messages, so only the names of the
 * command and of its options are kept.
 */
export function commandForLog(args: readonly string[]): string {
  const firstOption = args.findIndex((arg) => arg.startsWith('-'))
  const words = firstOption < 0 ? args : args.slice(0, firstOption)
  const options = args.filter((arg) => /^--?[a-z]/i.test(arg)).map((arg) => arg.split('=')[0])
  return [...words.slice(0, 2), ...(words.length > 2 ? ['…'] : []), ...options].join(' ')
}
