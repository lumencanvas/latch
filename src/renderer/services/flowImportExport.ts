/**
 * Flow files in and out (REFACTOR_PLAN 3.1): exporting a flow (with the subflows it runs) or the
 * whole library, secrets left out as the person chose; downloads; importing a file into a flow
 * library (new ids where they clash, code disabled unless trusted, the report); the trust prompt's
 * code policy; the file picker; the bundled sample flow. The flows store's actions call these with
 * the flows they read or change; nothing here reads a store.
 */
import { nanoid } from 'nanoid'
import { hostsSubflow } from '@/engine/expandGraph'
import { nameDevices } from '@/services/deviceNames'
import * as fileFormat from '@/services/fileFormat'
import { flowStateToDoc, docToFlowState, unimportable, type GetDef } from '@/services/flowDoc'
import { CODE_DISABLED_KEY, codeKeyOf, isCodeNodeType, needsReachPrompt, needsTrustPrompt, requestImportTrust, summarizeFlowTrust } from '@/services/security/flowTrust'
import type { FlowState } from '@/stores/flows'
import { downloadText, fileSlug } from '@/utils/download'
import { freshNodeIds, renewNodeIds } from '@/utils/renewNodeIds'
import { renameSubflowPresetKeys } from '@/utils/presets'
import { leaveOutDocSecrets, listDocSecrets, type DocSecret } from '@/utils/secretControls'

/** Structured result of an import (back-compat superset of the old shape). */
export interface ImportReport {
  success: boolean
  message: string
  count: number
  /** Nodes upgraded by a `migrate()` during load. */
  migrated?: number
  /** Unknown-type nodes kept as placeholders (preserving data + wires). */
  unknownNodes?: number
  /** Dangling edges dropped (an endpoint did not resolve). */
  droppedEdges?: number
  /** Non-fatal structural problems surfaced during a best-effort import. */
  warnings?: string[]
  /** Ids of the flows this import added (so a caller can open/activate them). */
  flowIds?: string[]
  /** Code (Function/Expression) nodes imported with their code disabled. */
  disabledCode?: number
}

/**
 * What an import does with code-bearing (Function/Expression) nodes:
 * `disable` stamps them `_codeDisabled` so their executor refuses to run the source;
 * `trust` imports them live. Defaults to `disable` — an import is external input.
 */
export type ImportCodePolicy = 'trust' | 'disable'

/**
 * Export choices: `secrets: 'remove'` leaves passwords, tokens and keys out of the copy (fields
 * empty, credentials cut out of text); `{ keep }` leaves out all but those values (keys from
 * `secretsInExport`); `'keep'` (the default) writes them all. `deviceNames` writes the cameras and
 * microphones picked by these names (`deviceNames()`), for a flow the native player plays.
 */
export interface ExportOptions {
  secrets?: 'keep' | 'remove' | { keep: ReadonlySet<string> }
  deviceNames?: ReadonlyMap<string, string>
}

/** What an import adds to: the flows store, or anything holding a flow list and an active flow. */
export interface FlowLibrary {
  flows: FlowState[]
  activeFlowId: string | null
}

/** Stamp every code node in the flows as disabled (the "open with code disabled" choice). */
function disableCodeNodes(flows: FlowState[]): number {
  let n = 0
  for (const flow of flows) {
    for (const node of flow.nodes) {
      const type = (node.data as Record<string, unknown> | undefined)?.nodeType
      if (typeof type === 'string' && isCodeNodeType(type)) {
        node.data = { ...node.data, [CODE_DISABLED_KEY]: true }
        n++
      }
    }
  }
  return n
}

/** Leave secrets out of export documents (copies, not the flow) as `secrets` says. */
function leaveOutSecrets(docs: fileFormat.LatchFlowDoc[], secrets: ExportOptions['secrets'], getDef: GetDef): void {
  if (!secrets || secrets === 'keep') return
  for (const d of docs) leaveOutDocSecrets(d, getDef, codeKeyOf, secrets === 'remove' ? undefined : secrets.keep)
}

/**
 * An imported flow's nodes keep their ids unless one is already open (or appears twice in the
 * import): then every imported node gets a new one (renewNodeIds), so a copy shares no Control
 * Panel, scenes, bindings, motions or running state with the original (audit 2026-12-03 #16).
 */
function renewCollidingNodeIds(imported: FlowState[], open: readonly FlowState[]): void {
  const seen = new Set(open.flatMap((f) => f.nodes.map((n) => n.id)))
  let collides = false
  for (const f of imported) {
    for (const n of f.nodes) {
      if (seen.has(n.id)) collides = true
      seen.add(n.id)
    }
  }
  if (!collides) return
  // Each flow its own new ids (a file could hold one id in two flows); Watch lists see them all.
  const maps = imported.map(freshNodeIds)
  const named = new Map<string, string>()
  for (const m of maps) for (const [from, to] of m) if (!named.has(from)) named.set(from, to)
  imported.forEach((f, i) => renewNodeIds(f, maps[i], named))
}

/** The subflows a flow runs, nested ones included (each once; never the flow itself). */
export function subflowsUsedBy(flow: FlowState, flows: readonly FlowState[]): FlowState[] {
  const found = new Map<string, FlowState>()
  const visit = (f: FlowState) => {
    for (const n of f.nodes) {
      const id = hostsSubflow(n.data?.nodeType) ? n.data?.subflowId : undefined
      if (typeof id !== 'string' || id === flow.id || found.has(id)) continue
      const sub = flows.find((x) => x.id === id && x.isSubflow)
      if (!sub) continue
      found.set(id, sub)
      visit(sub)
    }
  }
  visit(flow)
  return [...found.values()]
}

// Serialization writes the `.latch` v2 format (FILE_FORMAT_SPEC). Legacy v1.0 / v1.0.0 files
// remain readable via migrateToExport on import.
/**
 * One flow as a file. A flow that uses subflows is written with them (every subflow it reaches,
 * nested ones too) as a multi-flow file, so it runs where it's opened; any other flow is a
 * single document, as before.
 */
export function exportFlowJson(flow: FlowState, flows: readonly FlowState[], getDef: GetDef, opts: ExportOptions = {}): string {
  const subflows = subflowsUsedBy(flow, flows)
  const docs = [flow, ...subflows].map((f) => flowStateToDoc(f, getDef))
  // Left out: blank, so whoever opens it types their own (the docs are copies, not the flow).
  leaveOutSecrets(docs, opts.secrets, getDef)
  if (opts.deviceNames) nameDevices(docs, getDef, opts.deviceNames)
  if (!subflows.length) return fileFormat.serializeDocument(docs[0])
  return fileFormat.serializeExport({
    format: fileFormat.FORMAT,
    formatVersion: fileFormat.FORMAT_VERSION,
    activeFlowId: flow.id,
    exportedFlows: docs,
  })
}

/** Every flow in one file, naming the active one. */
export function exportLibraryJson(flows: readonly FlowState[], activeFlowId: string | null, getDef: GetDef, opts: ExportOptions = {}): string {
  const docs = flows.map((flow) => flowStateToDoc(flow, getDef))
  leaveOutSecrets(docs, opts.secrets, getDef)
  return fileFormat.serializeExport({
    format: fileFormat.FORMAT,
    formatVersion: fileFormat.FORMAT_VERSION,
    activeFlowId: activeFlowId ?? undefined,
    exportedFlows: docs,
  })
}

/** The values holding secrets (passwords, tokens, keys, credentials in text) these flows' files would carry. */
export function secretsInFlows(flows: readonly FlowState[], getDef: GetDef): DocSecret[] {
  return flows.flatMap((f) => listDocSecrets(flowStateToDoc(f, getDef), getDef, codeKeyOf))
}

/** Download one flow's file, named after the flow (the format Import and Paste read). */
export function downloadFlowFile(flowName: string, json: string): void {
  downloadText(json, `${fileSlug(flowName)}.latch.json`, 'application/json')
}

/** Download the whole library's file, named by today's date. */
export function downloadLibraryFile(json: string): void {
  downloadText(json, `latch-project-${new Date().toISOString().split('T')[0]}.json`, 'application/json')
}

/** Import a file's first flow into the library as a new flow (a fresh id), made active. Null if refused. */
export function importFlowInto(library: FlowLibrary, json: string, getDef: GetDef, options: { codePolicy?: ImportCodePolicy } = {}): FlowState | null {
  try {
    const raw = JSON.parse(json)
    if (!fileFormat.looksLikeLatchFile(raw)) {
      console.error('Failed to import flow: not a LATCH flow file')
      return null
    }
    const exported = fileFormat.migrateToExport(raw)
    const doc = exported.exportedFlows[0]
    if (!doc) return null
    const broken = unimportable(doc, getDef)
    if (broken) {
      console.error(`Failed to import flow: ${broken}`)
      return null
    }
    const { flow } = docToFlowState(doc, getDef)
    if ((options.codePolicy ?? 'disable') === 'disable') disableCodeNodes([flow])
    flow.id = nanoid() // single-flow import always gets a fresh id
    renewCollidingNodeIds([flow], library.flows)
    flow.dirty = true
    library.flows.push(flow)
    library.activeFlowId = flow.id
    return flow
  } catch (e) {
    console.error('Failed to import flow:', e)
    return null
  }
}

/** Import a file's flows into the library (merged, or replacing it), and say what came in. */
export function importFlowsInto(
  library: FlowLibrary,
  jsonString: string,
  getDef: GetDef,
  options: { replace?: boolean; codePolicy?: ImportCodePolicy } = {}
): ImportReport {
  try {
    const raw = JSON.parse(jsonString)
    if (!fileFormat.looksLikeLatchFile(raw)) {
      return { success: false, message: 'Invalid file: not a LATCH flow', count: 0 }
    }
    const exported = fileFormat.migrateToExport(raw)
    if (exported.exportedFlows.length === 0) {
      return { success: false, message: 'Invalid file: no flows found', count: 0 }
    }

    for (const doc of exported.exportedFlows) {
      const broken = unimportable(doc, getDef)
      if (broken) return { success: false, message: `Can't import this file: ${broken}`, count: 0 }
    }
    const results = exported.exportedFlows.map((doc) => docToFlowState(doc, getDef))
    const importedFlows = results.map((r) => r.flow)
    const disabledCode =
      (options.codePolicy ?? 'disable') === 'disable' ? disableCodeNodes(importedFlows) : 0

    // Dirty until written: Save and autosave write only flows with unsaved changes.
    for (const f of importedFlows) { f.open = true; f.dirty = true }
    if (options.replace) {
      library.flows = importedFlows
    } else {
      // Merge: add imported flows, re-id duplicates.
      renewCollidingNodeIds(importedFlows, library.flows)
      const open = new Set(library.flows.map((f) => f.id))
      const taken = new Set(open)
      const newId = new Map<string, string>()
      for (const flow of importedFlows) {
        if (taken.has(flow.id)) {
          const id = nanoid()
          // What the file means by an id it shares with an open flow is its own copy. An id the
          // file holds twice keeps meaning its first flow, so only the first clash is recorded.
          if (open.has(flow.id) && !newId.has(flow.id)) newId.set(flow.id, id)
          flow.id = id
          flow.name = `${flow.name} (imported)`
        }
        taken.add(flow.id)
        library.flows.push(flow)
      }
      if (exported.activeFlowId && newId.has(exported.activeFlowId)) exported.activeFlowId = newId.get(exported.activeFlowId)!
      // Subflow nodes in the file run the file's subflows, under their new ids.
      if (newId.size) {
        for (const flow of importedFlows) {
          for (const n of flow.nodes) {
            const id = hostsSubflow(n.data?.nodeType) ? newId.get(n.data?.subflowId as string) : undefined
            if (id) n.data = { ...n.data, subflowId: id }
          }
          renameSubflowPresetKeys(flow.presets, newId)
        }
      }
    }

    // Set active flow if specified and present.
    if (exported.activeFlowId && library.flows.some((f) => f.id === exported.activeFlowId)) {
      library.activeFlowId = exported.activeFlowId
    } else if (library.flows.length > 0 && !library.activeFlowId) {
      library.activeFlowId = library.flows[0].id
    }

    const totals = results.reduce(
      (a, r) => ({ migrated: a.migrated + r.migrated, unknown: a.unknown + r.unknownNodes, dropped: a.dropped + r.droppedEdges }),
      { migrated: 0, unknown: 0, dropped: 0 }
    )
    const warnings = results.flatMap((r) => r.errors)
    const nodeCount = importedFlows.reduce((a, f) => a + f.nodes.length, 0)
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
    const parts = [`Imported ${plural(importedFlows.length, 'flow')} (${plural(nodeCount, 'node')})`]
    if (totals.migrated) parts.push(`migrated ${plural(totals.migrated, 'node')}`)
    if (totals.unknown) parts.push(`${plural(totals.unknown, 'unknown node')} kept as ${totals.unknown === 1 ? 'a placeholder' : 'placeholders'}`)
    if (totals.dropped) parts.push(`dropped ${plural(totals.dropped, 'dangling edge')}`)
    if (disabledCode) parts.push(`${plural(disabledCode, 'code node')} disabled until you enable ${disabledCode === 1 ? 'it' : 'them'}`)
    if (warnings.length) parts.push(`${plural(warnings.length, 'warning')}`)

    console.log(`[Flows] ${parts.join(', ')}`)
    if (warnings.length) console.warn('[Flows] Import warnings:', warnings)
    return {
      success: true,
      message: parts.join(', '),
      count: importedFlows.length,
      flowIds: importedFlows.map((f) => f.id),
      migrated: totals.migrated,
      unknownNodes: totals.unknown,
      droppedEdges: totals.dropped,
      ...(disabledCode ? { disabledCode } : {}),
      ...(warnings.length ? { warnings } : {}),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('[Flows] Import failed:', message)
    return { success: false, message: `Import failed: ${message}`, count: 0 }
  }
}

/** Why this flow JSON can't be imported (a structural problem validation finds), or null. */
export function whyNotImportable(jsonString: string, getDef: GetDef): string | null {
  try {
    const raw = JSON.parse(jsonString)
    if (!fileFormat.looksLikeLatchFile(raw)) return null // importFlows reports that itself
    for (const doc of fileFormat.migrateToExport(raw).exportedFlows) {
      const broken = unimportable(doc, getDef)
      if (broken) return broken
    }
  } catch {
    return null
  }
  return null
}

/**
 * How to import EXTERNAL flow JSON (a file the user picked / dropped): when the file carries
 * executable code (Function/Expression nodes) the user is shown what it contains and chooses: open
 * with code disabled (default), trust and run, or cancel. Files without code get 'disable' without
 * a prompt. A refusal or a cancel comes back as the import's report. See
 * services/security/flowTrust.ts.
 */
export async function importCodePolicy(jsonString: string, getDef: GetDef): Promise<ImportCodePolicy | ImportReport> {
  // A file that can't be imported is refused before anyone is asked to trust it.
  const problem = whyNotImportable(jsonString, getDef)
  if (problem) return { success: false, message: `Can't import this file: ${problem}`, count: 0 }
  let docs: fileFormat.LatchFlowDoc[] = []
  try {
    const raw = JSON.parse(jsonString)
    if (fileFormat.looksLikeLatchFile(raw)) docs = fileFormat.migrateToExport(raw).exportedFlows
  } catch {
    // Malformed input: fall through — importFlows produces the proper error report.
  }
  const summary = summarizeFlowTrust(docs, getDef)
  // Fail closed: with no prompt shown the policy is still 'disable' — a no-op when the file
  // truly has no code nodes, and a backstop for anything the summary failed to see.
  let codePolicy: ImportCodePolicy = 'disable'
  if (needsTrustPrompt(summary)) {
    const decision = await requestImportTrust(summary)
    if (decision === 'cancel') return { success: false, message: 'Import cancelled', count: 0 }
    codePolicy = decision
  } else if (needsReachPrompt(summary)) {
    // No code, but it can use the camera, devices or the network: open or cancel (decision 53).
    // With no prompt to show (tests, a failed modal) it opens, as files without code always did.
    if ((await requestImportTrust(summary)) === 'cancel') return { success: false, message: 'Import cancelled', count: 0 }
  }
  return codePolicy
}

/** Ask for a flow file and hand its text to `read`; a cancel or an unreadable file is the report. */
export function pickFlowFile(read: (text: string) => Promise<ImportReport>): Promise<ImportReport> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'

    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) {
        resolve({ success: false, message: 'No file selected', count: 0 })
        return
      }

      try {
        const text = await file.text()
        resolve(await read(text))
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        resolve({ success: false, message: `Failed to read file: ${message}`, count: 0 })
      }
    }

    input.oncancel = () => {
      resolve({ success: false, message: 'Import cancelled', count: 0 })
    }

    input.click()
  })
}

/** The bundled sample flow's file (public/sample-flow.json), or null if it can't be had. */
export async function fetchSampleFlow(): Promise<string | null> {
  try {
    const response = await fetch('./sample-flow.json')
    if (!response.ok) {
      console.warn('[Flows] Sample flow not found')
      return null
    }

    return await response.text()
  } catch (error) {
    console.warn('[Flows] Failed to load sample flow:', error)
    return null
  }
}

/** Run `load` (the sample flow) on a first visit only; remembered once it loaded. */
export async function onFirstVisit(load: () => Promise<boolean>): Promise<boolean> {
  const FIRST_VISIT_KEY = 'latch_has_visited'

  if (localStorage.getItem(FIRST_VISIT_KEY)) {
    return false
  }

  const loaded = await load()
  if (loaded) {
    localStorage.setItem(FIRST_VISIT_KEY, 'true')
    console.log('[Flows] Loaded sample flow for first-time user')
  }
  return loaded
}
