import * as fs from 'fs'
import * as path from 'path'

/** For files that hold keys, tokens or private text: only this account may read them. */
export const PRIVATE_FILE = 0o600
export const PRIVATE_DIR = 0o700

/**
 * Replaces a file in one step, so a crash can never leave half of it. Writes
 * through a link, and only the user can read the result.
 */
export async function replaceFile(file: string, content: string): Promise<void> {
  const target = fs.existsSync(file) ? await fs.promises.realpath(file) : file
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
  try {
    await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: PRIVATE_DIR })
    await fs.promises.writeFile(tmp, content, { encoding: 'utf-8', mode: PRIVATE_FILE })
    await fs.promises.rename(tmp, target)
  } catch (err) {
    await fs.promises.unlink(tmp).catch(() => {})
    throw err
  }
}

/**
 * Takes the access of other accounts away from a folder and the files directly in it.
 * Earlier versions created them readable for everyone on the computer. Windows keeps
 * the home folder private by itself.
 */
export function makePrivate(dir: string): void {
  if (process.platform === 'win32') return
  try {
    removeOthers(dir)
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile()) removeOthers(path.join(dir, entry.name))
    }
  } catch (error: any) {
    if (error.code !== 'ENOENT') console.warn(`[PrivateFiles] Could not make ${dir} private:`, error.message)
  }
}

function removeOthers(file: string): void {
  const mode = fs.statSync(file).mode & 0o777
  if (mode & 0o077) fs.chmodSync(file, mode & 0o700)
}
