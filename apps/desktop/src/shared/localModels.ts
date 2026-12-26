/** Local models, which Ollama runs on this computer. */

export interface InstalledModel {
  /** Ollama's own name with the version, e.g. `qwen3:8b`. */
  id: string
  /** In bytes. */
  size: number
}

export interface ModelDownloadProgress {
  modelName: string
  progress: number
  /** `ended` comes last, whether it worked or not. */
  status: 'preparing' | 'downloading' | 'verifying' | 'ended'
}

export interface ModelActionResult {
  success: boolean
  /** Ollama's own words, when it gave a reason. */
  message?: string
  reason?: 'notRunning' | 'interrupted' | 'noSpace' | 'unknownModel'
  /** Bytes the download needs and has, for `noSpace`. */
  space?: { needed: number; free: number }
}

/**
 * The full name of a model, also from the command that ollama.com offers for
 * copying. Ollama reads a name without a version as `latest`; older versions
 * of this app saved such names.
 */
export function localModelId(name: string): string {
  const id = name.trim().replace(/^ollama\s+(run|pull)\s+/, '')
  return id.includes(':') ? id : `${id}:latest`
}

export interface Computer {
  /** Memory in GB. */
  ram: number
  platform: string
  arch: string
}

interface SuggestedModel {
  id: string
  name: string
  /** What it is good at: the end of a `models.about` text. */
  about: 'strongest' | 'quick' | 'solid' | 'everyday' | 'small'
  /** Bytes to download. Macs with Apple chips get the model in another format. */
  size: { appleChip: number; other: number }
  /** GB of memory: what the model takes, and what the computer should have so that other apps still run. */
  memory: { model: number; computer: number }
  /** Takes minutes to answer without a strong graphics card. */
  needsGraphics?: boolean
}

/** The best one first. All can use tools. */
const SUGGESTED_MODELS: SuggestedModel[] = [
  { id: 'qwen3.8:27b', name: 'Qwen 3.8 27B', about: 'strongest', size: { appleChip: 19_442_267_551, other: 17_741_872_154 }, memory: { model: 22, computer: 32 }, needsGraphics: true },
  { id: 'gemma4:26b', name: 'Gemma 4 26B', about: 'quick', size: { appleChip: 16_146_867_483, other: 18_731_025_629 }, memory: { model: 22, computer: 32 }, needsGraphics: true },
  { id: 'gemma4:12b', name: 'Gemma 4 12B', about: 'solid', size: { appleChip: 7_714_091_504, other: 8_021_618_941 }, memory: { model: 12, computer: 24 }, needsGraphics: true },
  { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', about: 'everyday', size: { appleChip: 7_639_229_431, other: 6_550_825_550 }, memory: { model: 10, computer: 16 } },
  { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', about: 'small', size: { appleChip: 3_973_305_013, other: 3_324_173_934 }, memory: { model: 6, computer: 8 } },
]

export type Fit = 'fits' | 'slow' | 'tooBig'

export interface OfferedModel extends Pick<SuggestedModel, 'id' | 'name' | 'about'> {
  /** Bytes to download. */
  size: number
  /** GB of memory the computer should have. */
  memory: number
  fit: Fit
  /** The one to take on this computer. */
  suggested: boolean
}

/** There, graphics and programs share all of the memory. */
export const hasAppleChip = ({ platform, arch }: Computer) => platform === 'darwin' && arch === 'arm64'

/** Windows leaves out what it keeps for the graphics: 14 or 15 GB on a computer with 16. */
const REPORTED_MEMORY = 0.85

function fitOf({ memory, needsGraphics }: SuggestedModel, computer: Computer): Fit {
  if (computer.ram < memory.model) return 'tooBig'
  if (computer.ram < memory.computer * REPORTED_MEMORY) return 'slow'
  return needsGraphics && !hasAppleChip(computer) ? 'slow' : 'fits'
}

/** What runs well on this computer comes first. */
export function modelsFor(computer: Computer): OfferedModel[] {
  const rated = SUGGESTED_MODELS.map((model) => ({ model, fit: fitOf(model, computer) }))
  const sorted = (['fits', 'slow', 'tooBig'] as const).flatMap((fit) => rated.filter((entry) => entry.fit === fit))
  return sorted.map(({ model: { id, name, about, size, memory }, fit }, index) => ({
    id,
    name,
    about,
    size: hasAppleChip(computer) ? size.appleChip : size.other,
    memory: memory.computer,
    fit,
    suggested: index === 0 && fit === 'fits',
  }))
}

export function localModelName(id: string): string {
  return SUGGESTED_MODELS.find((model) => model.id === id)?.name ?? id
}
