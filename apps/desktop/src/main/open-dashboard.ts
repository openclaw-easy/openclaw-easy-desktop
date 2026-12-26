import { safeOpenExternal } from './safe-open-external'

type RunOpenClaw = (args: string[], timeoutMs: number) => Promise<string | null>

const TIMEOUT_MS = 45_000

/**
 * Opens OpenClaw's own dashboard in the browser, signed in through a link that
 * works once. The link and the command's output are secrets: never log them.
 */
export async function openDashboard(run: RunOpenClaw, open = safeOpenExternal): Promise<boolean> {
  const ask = (args: string[]) => run(args, TIMEOUT_MS).then((output) => output ?? '', (error: Error) => error.message)

  let answer = await ask(['dashboard', '--json', '--browser-only'])
  // OpenClaw before December 2026 also has the one-time link, but not this option.
  if (/(unknown|not recognize) option/i.test(answer)) answer = await ask(['dashboard', '--json'])

  const link = readLink(answer)
  if (link) return open(link)
  console.error('[Dashboard] Could not get a one-time link')
  return false
}

function readLink(answer: string): string | undefined {
  try {
    const { ok, browserUrl } = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1))
    return ok ? browserUrl : undefined
  } catch {
    return undefined
  }
}
