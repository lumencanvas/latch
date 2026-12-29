/** A flow's show, as `latch` reads one (`native/crates/latch-cli/src/show.rs`), from what this browser keeps. */
import { kokoroAgreedNatively } from '@/services/ai/kokoro'
import { SAMPLES, sampleUrl } from '@/services/assets/samples'
import type { BaseConnectionConfig } from '@/services/connections/types'
import { assetStorage, customNodeStorage } from '@/services/database'
import type { AppNode } from './libraries'

type Bytes = Uint8Array<ArrayBuffer>
const encode = (value: unknown): Bytes => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
const bytesOf = async (from: Blob | Response): Promise<Bytes> => new Uint8Array(await from.arrayBuffer())

/** The nodes of a flow file, its subflows' included. */
export function nodesOf(flowFile: string): AppNode[] {
  const doc = JSON.parse(flowFile) as { flow?: { nodes?: AppNode[] }; exportedFlows?: { flow?: { nodes?: AppNode[] } }[] }
  return [doc, ...(doc.exportedFlows ?? [])].flatMap((d) => d.flow?.nodes ?? [])
}

/** The library's files the flow names (their ids are long and random, so an id anywhere in it is a name). */
async function assetsOf(flowFile: string): Promise<Record<string, Bytes>> {
  const files: Record<string, Bytes> = {}
  const keep = (id: string, name: string, bytes: Bytes) => {
    const extension = /\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? 'bin'
    files[`assets/${id.replace(':', '_')}.${extension}`] = bytes
  }
  const kept = new Set<string>()
  for (const { id, name, data } of await assetStorage.getAll()) {
    if (!data || !flowFile.includes(id)) continue
    kept.add(id)
    keep(id, name, await bytesOf(data))
  }
  // A sample this browser hasn't kept is read from the site. One's id can start another's.
  for (const sample of SAMPLES) {
    if (kept.has(sample.id) || !flowFile.includes(`${sample.id}"`) && !flowFile.includes(`${sample.id}\\"`)) continue
    const answer = await fetch(sampleUrl(sample))
    if (!answer.ok) throw new Error(`${sample.name} didn't download (${answer.status})`)
    keep(sample.id, sample.file, await bytesOf(answer))
  }
  return files
}

async function customNodesOf(nodes: AppNode[]): Promise<Record<string, Bytes>> {
  const files: Record<string, Bytes> = {}
  for (const id of new Set(nodes.map((n) => n.type))) {
    const node = await customNodeStorage.get(id)
    if (!node) continue
    files[`nodes/${id}/definition.json`] = encode(node.definition)
    if (node.wasm) files[`nodes/${id}/executor.wasm`] = new Uint8Array(node.wasm)
    else files[`nodes/${id}/executor.js`] = encode(node.code ?? '')
  }
  return files
}

export async function gatherShow(
  flow: string,
  connections: readonly BaseConnectionConfig[],
  window: 'window' | 'fullscreen' | 'kiosk',
): Promise<Record<string, Bytes>> {
  return {
    'flow.latch': encode(flow),
    'connections.json': encode(connections),
    'show.json': encode({ ...(kokoroAgreedNatively() ? { kokoro: true } : {}), ...(window === 'window' ? {} : { [window]: true }) }),
    ...await assetsOf(flow),
    ...await customNodesOf(nodesOf(flow)),
  }
}
