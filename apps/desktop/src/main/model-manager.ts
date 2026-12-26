import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { statfs } from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { shell } from 'electron';
import type { InstalledModel, ModelActionResult, ModelDownloadProgress } from '../shared/localModels';

/** Apps opened from the desktop do not get the terminal's PATH, so look in the usual places too. */
function findOllamaProgram(): string | null {
  const name = process.platform === 'win32' ? 'ollama.exe' : 'ollama';
  const folders = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/Applications/Ollama.app/Contents/Resources',
    path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama'),
  ];
  return folders.filter(Boolean).map((folder) => path.join(folder, name)).find((file) => existsSync(file)) ?? null;
}

export function modelFolder(): string {
  return process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
}

/** Free bytes on the disk that Ollama downloads to. */
async function freeModelSpace(): Promise<number> {
  let folder = modelFolder();
  // Ollama creates it with the first download.
  while (!existsSync(folder) && path.dirname(folder) !== folder) folder = path.dirname(folder);
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
}

/** Kept free after a download: a full disk stops the whole computer. */
const SPARE_BYTES = 2e9;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The local models of Ollama, through its HTTP API, which is the same on every system. */
export class ModelManager {
  private starting: Promise<boolean> | null = null;

  constructor(
    private readonly ollamaUrl = 'http://127.0.0.1:11434',
    private readonly findProgram = findOllamaProgram,
    private readonly freeSpace = freeModelSpace,
  ) {}

  /** True when Ollama answers. Starts it when it is installed but not running. */
  async checkOllamaAvailable(): Promise<boolean> {
    if (await this.isRunning()) return true;
    this.starting ??= this.startOllama().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async isRunning(): Promise<boolean> {
    try {
      return (await fetch(`${this.ollamaUrl}/api/version`, { signal: AbortSignal.timeout(2000) })).ok;
    } catch {
      return false;
    }
  }

  private async startOllama(): Promise<boolean> {
    const program = this.findProgram();
    if (!program) return false;
    const child = spawn(program, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', (error) => console.error('[ModelManager] Could not start Ollama:', error.message));
    child.unref();
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await this.isRunning()) return true;
    }
    return false;
  }

  /** The Models page notices by itself when the installation is done. */
  async installOllama(): Promise<void> {
    const page = { darwin: 'Ollama-darwin.zip', win32: 'windows' }[process.platform as string] ?? 'linux';
    await shell.openExternal(`https://ollama.com/download/${page}`);
  }

  async listInstalledModels(): Promise<InstalledModel[]> {
    if (!(await this.checkOllamaAvailable())) return [];
    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(10_000) });
      const { models } = (await response.json()) as { models?: Array<{ name: string; size: number }> };
      return (models ?? []).map(({ name, size }) => ({ id: name, size }));
    } catch (error) {
      console.error('[ModelManager] Could not list models:', errorText(error));
      return [];
    }
  }

  async installModel(
    modelId: string,
    onProgress: (progress: ModelDownloadProgress) => void = () => {},
  ): Promise<ModelActionResult> {
    const cancel = new AbortController();
    try {
      if (!(await this.checkOllamaAvailable())) return { success: false, reason: 'notRunning' };
      return await this.download(modelId, onProgress, cancel.signal);
    } catch (error) {
      console.error(`[ModelManager] ${modelId}:`, errorText(error));
      return { success: false, reason: 'interrupted' };
    } finally {
      cancel.abort();
      onProgress({ modelName: modelId, progress: 100, status: 'ended' });
    }
  }

  private async download(
    modelId: string,
    onProgress: (progress: ModelDownloadProgress) => void,
    signal: AbortSignal,
  ): Promise<ModelActionResult> {
    const response = await this.send('POST', '/api/pull', modelId, signal);
    if (!response.ok || !response.body) return { success: false, message: await this.failure(response) };

    // Ollama sends one JSON object per line, and a model is several files.
    const files = new Map<string, { total: number; completed: number }>();
    const decoder = new TextDecoder();
    let rest = '';
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split('\n');
      rest = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (!line.trim()) continue;
        const step = JSON.parse(line) as { status?: string; error?: string; digest?: string; total?: number; completed?: number };
        if (step.error?.includes('file does not exist')) return { success: false, reason: 'unknownModel' };
        if (step.error) return { success: false, message: step.error };
        if (step.status === 'success') return { success: true };
        if (step.digest && step.total) {
          // The first line about a file says how large it is, and how much of it is here from an earlier try.
          const isNew = !files.has(step.digest);
          files.set(step.digest, { total: step.total, completed: step.completed ?? 0 });
          const all = [...files.values()];
          const total = all.reduce((bytes, file) => bytes + file.total, 0);
          const completed = all.reduce((bytes, file) => bytes + file.completed, 0);
          const tooLarge = isNew && (await this.missingSpace(total - completed));
          if (tooLarge) return tooLarge;
          onProgress({ modelName: modelId, progress: Math.round((completed / total) * 100), status: 'downloading' });
        } else if (files.size === 0) {
          onProgress({ modelName: modelId, progress: 0, status: 'preparing' });
        } else {
          onProgress({ modelName: modelId, progress: 100, status: 'verifying' });
        }
      }
      if (done) return { success: false, reason: 'interrupted' };
    }
  }

  private async missingSpace(bytes: number): Promise<ModelActionResult | null> {
    if (bytes === 0) return null;
    const free = await this.freeSpace().catch(() => Infinity);
    const needed = bytes + SPARE_BYTES;
    return needed > free ? { success: false, reason: 'noSpace', space: { needed, free } } : null;
  }

  async removeModel(modelId: string): Promise<ModelActionResult> {
    if (!(await this.checkOllamaAvailable())) return { success: false, reason: 'notRunning' };
    try {
      const response = await this.send('DELETE', '/api/delete', modelId);
      return response.ok ? { success: true } : { success: false, message: await this.failure(response) };
    } catch (error) {
      console.error(`[ModelManager] ${modelId}:`, errorText(error));
      return { success: false, reason: 'interrupted' };
    }
  }

  private send(method: string, route: string, model: string, signal?: AbortSignal): Promise<Response> {
    return fetch(`${this.ollamaUrl}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      signal,
    });
  }

  private async failure(response: Response): Promise<string> {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? `Ollama answered with HTTP ${response.status}`;
  }
}
