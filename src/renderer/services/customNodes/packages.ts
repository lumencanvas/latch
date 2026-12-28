/**
 * Custom nodes as their authors keep them: a folder with a `definition.json` and one executor.
 * `readPackages` finds them among files someone picked or dropped: one folder or a folder of them, the
 * two files by themselves, or a zip of any of these. Nothing in them is run.
 */
import { formatCapabilityConsent } from '@/services/security/capabilities'
import { nodeTrust } from '@/services/security/trust'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { getPlatform } from '@/utils/platform'
import { validateDefinition, validateSpecExtras } from './validator'

export const DEFINITION = 'definition.json'
export const EXECUTORS = ['executor.js', 'executor.ts', 'executor.wasm']
/** An executor is some code, or a small module. */
const MAX_BYTES = 32 * 1024 * 1024

export interface PickedFile {
  /** With the folders it's in. */
  path: string
  size: number
  /** When it was last saved, in milliseconds, for one on the computer. */
  modified?: number
  bytes(): Promise<Uint8Array>
}

/** One that can be added, once someone has looked at it. */
export interface NodePackage {
  /** The folder it was found in, `/` at its end. */
  folder: string
  /** What its files were when they were read (`stampOf`). */
  stamp: string
  /** As its author wrote it: loading checks it again. */
  definition: unknown
  checked: NodeDefinition
  executor: { file: string; source?: string; wasm?: Uint8Array }
  /** What it says it will use, in words. */
  uses: string[]
  /** It says it isn't for this app. */
  elsewhere: boolean
}

export interface PickedPackages {
  packages: NodePackage[]
  /** What couldn't be read, and why. */
  problems: string[]
}

const slash = (path: string): number => path.lastIndexOf('/') + 1
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What a package says it is. LATCH's own nodes can't be taken over: every flow with one would run it. */
export function readDefinition(written: unknown): NodeDefinition {
  const definition = validateDefinition(written)
  const there = useNodesStore().getDefinition(definition.id)
  if (there && nodeTrust(there) === 'core') throw new Error(`“${definition.id}” is one of LATCH's own nodes: give yours another id`)
  return definition
}

/** A zip's files that could be a node's. */
async function unzipped(zip: PickedFile): Promise<PickedFile[]> {
  const { unzip } = await import('fflate')
  const bytes = await zip.bytes()
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(bytes, {
      filter: (f) => [DEFINITION, ...EXECUTORS].includes(f.name.slice(slash(f.name))) && f.originalSize <= MAX_BYTES,
    }, (error, out) => (error ? reject(error) : resolve(out)))
  })
  return Object.entries(files).map(([path, b]) => ({ path: `${zip.path}/${path}`, size: b.length, bytes: async () => b }))
}

/** The dates and sizes of a node's files: another once one is saved. */
export const stampOf = (files: PickedFile[]): string =>
  files.map((f) => `${f.path.slice(slash(f.path))} ${f.modified} ${f.size}`).sort().join('\n')

/** The node in one folder, `folder` being its path among `files`. */
export async function readPackage(folder: string, files: PickedFile[]): Promise<NodePackage> {
  const inIt = (name: string) => files.find((f) => f.path === folder + name)
  const written = inIt(DEFINITION)
  if (!written) throw new Error(`there's no ${DEFINITION} in its folder`)
  const executors = EXECUTORS.map(inIt).filter((f) => f !== undefined)
  if (!executors.length) throw new Error(`it has no executor: add one of ${EXECUTORS.join(', ')}`)
  if (executors.length > 1) throw new Error(`it has more than one executor (${executors.map((f) => f.path.slice(folder.length)).join(', ')}): keep one`)
  const [executor] = executors
  if (executor.size > MAX_BYTES) throw new Error('its executor is over 32 MB')
  const definition: unknown = JSON.parse(text(await written.bytes()))
  const checked = readDefinition(definition)
  const { models } = validateSpecExtras(definition)
  const file = executor.path.slice(folder.length)
  const bytes = await executor.bytes()
  return {
    folder,
    stamp: stampOf([written, executor]),
    definition,
    checked,
    executor: file === 'executor.wasm' ? { file, wasm: bytes } : { file, source: text(bytes) },
    uses: formatCapabilityConsent({ ...checked, models }),
    elsewhere: !checked.platforms.includes(getPlatform()),
  }
}

export async function readPackages(picked: PickedFile[]): Promise<PickedPackages> {
  const result: PickedPackages = { packages: [], problems: [] }
  const files: PickedFile[] = []
  for (const f of picked) {
    if (!f.path.toLowerCase().endsWith('.zip')) files.push(f)
    else await unzipped(f).then((inZip) => files.push(...inZip), (e) => result.problems.push(`${f.path} can't be opened: ${why(e)}`))
  }
  // What a build or a package manager leaves beside a node can hold others' definitions.
  const folders = files.filter((f) => f.path.slice(slash(f.path)) === DEFINITION && !/(^|\/)(node_modules|target|\..+)\//.test(f.path))
  for (const { path } of folders) {
    const folder = path.slice(0, slash(path))
    await readPackage(folder, files).then(
      (p) => result.packages.push(p),
      (e) => result.problems.push(`“${folder.slice(0, -1) || DEFINITION}” can't be added: ${why(e)}`),
    )
  }
  if (!folders.length && !result.problems.length) result.problems.push(`There's no ${DEFINITION} in that, so no node.`)
  return result
}
