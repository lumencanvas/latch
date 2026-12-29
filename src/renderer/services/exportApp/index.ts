/**
 * Export App in a browser: the released player (`parts.ts`) with the flow in it, made here and saved as a
 * zip. The desktop app has a player of its own (`src/main/exportApp.ts`).
 */
import type { BaseConnectionConfig } from '@/services/connections/types'
import { customNodeStorage } from '@/services/database'
import { WorkerFacade } from '@/services/worker/WorkerFacade'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { downloadBlob } from '@/utils/download'
import { librariesOf } from './libraries'
import { fileName, type AppOrder } from './makeApp'
import { fetchPart, playerParts, type AppSystem, type PlayerPart } from './parts'
import { gatherShow, nodesOf } from './show'

export type { AppSystem }

const LABELS: Record<AppSystem, string> = {
  'mac-arm64': 'Mac (Apple silicon: M1 and later)',
  'mac-x64': 'Mac (Intel)',
  win: 'Windows',
  linux: 'Linux',
}

/** What a flow's app would be on one system. */
export interface AppChoice {
  system: AppSystem
  label: string
  /** To download first. */
  bytes: number
  /** Nodes that won't run there, by name: the player has no library for them. */
  without: string[]
  /** It opens on any Mac: Apple has notarized the player it's a copy of. */
  notarized: boolean
}

export interface AppPlan {
  choices: AppChoice[]
  /** The computer this is, as far as it can be told. */
  here: AppSystem
  /** Nodes newer than the released player, by name. */
  tooNew: string[]
}

async function thisSystem(): Promise<AppSystem> {
  const agent = navigator.userAgent
  if (/Windows/.test(agent)) return 'win'
  if (/Linux|X11|CrOS/.test(agent)) return 'linux'
  // Every Mac says it's an Intel one; Chrome and Edge can be asked.
  const more = (navigator as { userAgentData?: { getHighEntropyValues(asked: string[]): Promise<{ architecture?: string }> } }).userAgentData
  const { architecture } = (await more?.getHighEntropyValues(['architecture']).catch(() => undefined)) ?? {}
  return architecture === 'x86' ? 'mac-x64' : 'mac-arm64'
}

function partsFor(flow: string, system: AppSystem, there: Record<string, PlayerPart>) {
  const needs = nodesOf(flow).flatMap((node) => librariesOf(node, system).map((library) => ({ library, type: node.type })))
  const libraries = [...new Set(needs.map((n) => n.library))].filter((library) => there[library])
  return {
    parts: [there.latch, ...libraries.map((library) => there[library])],
    without: needs.filter((n) => !there[n.library]).map((n) => n.type),
  }
}

/** What can be made of a flow. It throws when the player can't be reached. */
export async function planApp(flowId: string): Promise<AppPlan> {
  const { systems, nodes, notarized } = await playerParts()
  const flow = useFlowsStore().exportFlow(flowId)
  const name = (type: string) => useNodesStore().getDefinition(type)?.name ?? type
  const names = (types: string[]) => [...new Set(types)].map(name)
  const own = new Set([...nodes, ...await customNodeStorage.ids()])
  return {
    here: await thisSystem(),
    choices: (Object.keys(LABELS) as AppSystem[]).flatMap((system) => {
      const there = systems[system]
      if (!there?.latch) return []
      const { parts, without } = partsFor(flow, system, there)
      return [{ system, label: LABELS[system], bytes: parts.reduce((sum, p) => sum + p.bytes, 0), without: names(without), notarized: !!notarized?.includes(system) }]
    }),
    tooNew: names(nodesOf(flow).map((n) => n.type).filter((type) => !own.has(type))),
  }
}

class AppMaker extends WorkerFacade {
  protected createWorker(): Worker {
    return new Worker(new URL('./makeApp.worker.ts', import.meta.url), { type: 'module' })
  }

  protected get label(): string {
    return 'Export App'
  }

  protected handleMessage(data: unknown): void {
    const said = data as { id: number; app?: Blob; failed?: string }
    if (said.app) this.settle(said.id, said.app)
    else this.fail(said.id, new Error(said.failed))
  }

  async make(order: AppOrder): Promise<Blob> {
    try {
      return await this.request<Blob>({ order }, { transfer: [...order.parts, ...Object.values(order.show)].map((b) => b.buffer) })
    } finally {
      this.terminate()
    }
  }
}

export interface AppWish {
  system: AppSystem
  window: 'window' | 'fullscreen' | 'kiosk'
  name: string
  flow: string
  connections: readonly BaseConnectionConfig[]
}

/** Makes the app and saves it, `said` hearing how much of the player has arrived (0 to 1). Resolves to the file's name. */
export async function saveApp(wish: AppWish, said: (part: number) => void): Promise<string> {
  const { version, systems } = await playerParts()
  const { parts } = partsFor(wish.flow, wish.system, systems[wish.system] ?? {})
  const total = parts.reduce((sum, p) => sum + p.bytes, 0)
  let come = 0
  const show = await gatherShow(wish.flow, wish.connections, wish.window)
  const icon = new Uint8Array(await (await fetch(`${import.meta.env.BASE_URL}icon.icns`)).arrayBuffer())
  const zips: AppOrder['parts'] = []
  for (const part of parts) zips.push(await fetchPart(version, part, (bytes) => said(Math.min(1, (come += bytes) / total))))
  const app = await new AppMaker().make({ system: wish.system, name: wish.name, show, parts: zips, run: parts.flatMap((p) => p.run), icon })
  const file = `${fileName(wish.name)}.zip`
  downloadBlob(app, file)
  return file
}
