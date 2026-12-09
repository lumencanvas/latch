import { useAgentStore } from '@/stores/agent'
import { useFlowsStore } from '@/stores/flows'
import { createSnapshot } from '@/stores/history'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { validateSchema } from './schema'
import {
  ToolError,
  type AgentMode,
  type AgentTool,
  type AgentTransport,
  type ConsentDecision,
  type ConsentRequest,
  type ToolEnv,
  type ToolResult,
  type ToolTier,
} from './types'

/**
 * The agent tool registry. Every call, whatever transport it came in on, goes through one
 * pipeline: lookup → mode gate → schema validation → rate limit → consent → serial queue →
 * execute → result cap → activity log. Transports (WebMCP, the relay) only adapt the shape.
 */

export const RESULT_TEXT_CAP = 64 * 1024
const CALL_TIMEOUT_MS = 30_000
const MAX_FLOW_NODES = 2000

const MUTATING: ReadonlySet<ToolTier> = new Set(['edit', 'run', 'consequential'])

export function isMutating(tier: ToolTier): boolean {
  return MUTATING.has(tier)
}

/** Annotations derive from the tier, never hand-set (a contract test pins this). */
export function annotationsFor(tool: AgentTool): { readOnlyHint: boolean; consequentialHint: boolean; untrustedContentHint: boolean } {
  return {
    readOnlyHint: tool.tier === 'read' || tool.tier === 'sensitive-read',
    consequentialHint: tool.tier === 'run' || tool.tier === 'consequential',
    untrustedContentHint: !!tool.untrustedOutput,
  }
}

/** Which tiers each mode allows at all ('ask' and 'edit' still prompt for some). */
const MODE_TIERS: Record<AgentMode, ReadonlySet<ToolTier>> = {
  off: new Set(),
  read: new Set(['read']),
  ask: new Set(['read', 'sensitive-read', 'edit', 'run', 'consequential']),
  edit: new Set(['read', 'sensitive-read', 'edit', 'run', 'consequential']),
}

/** null = no prompt; otherwise the prompt scope. */
function consentScope(mode: AgentMode, tier: ToolTier): 'once' | 'session' | null {
  if (tier === 'read') return null
  if (tier === 'consequential') return 'once'
  if (tier === 'edit') return mode === 'edit' ? null : 'session'
  return 'session' // sensitive-read, run
}

// ── consent resolver (injected by the mounted modal; default deny) ──────────────────────────
export type ConsentResolver = (req: ConsentRequest) => Promise<ConsentDecision>
const denyAll: ConsentResolver = async () => 'deny'
let consentResolver: ConsentResolver = denyAll
export function setAgentConsentResolver(fn: ConsentResolver | null) {
  consentResolver = fn ?? denyAll
}
/** Ask the person something outside a tool call (an Agent node's goal that came in on a wire). */
export function askAgentConsent(req: ConsentRequest): Promise<ConsentDecision> {
  return consentResolver(req)
}

// ── rate limiting: token buckets per class ──────────────────────────────────────────────────
class Bucket {
  private tokens: number
  private last = performance.now()
  constructor(private readonly rate: number, private readonly burst: number) {
    this.tokens = burst
  }
  take(): number {
    const now = performance.now()
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate)
    this.last = now
    if (this.tokens >= 1) {
      this.tokens -= 1
      return 0
    }
    return Math.ceil(((1 - this.tokens) / this.rate) * 1000)
  }
}

function truncateJSON(value: unknown, max = 600): string {
  let s: string
  try { s = JSON.stringify(value) ?? '' } catch { s = String(value) }
  return s.length > max ? `${s.slice(0, max)}…` : s
}

function textResult(text: string, isError = false): ToolResult {
  return isError ? { content: [{ type: 'text', text }], isError: true } : { content: [{ type: 'text', text }] }
}

function isToolResult(v: unknown): v is ToolResult {
  return !!v && typeof v === 'object' && Array.isArray((v as ToolResult).content)
}

/** Plain objects become JSON text plus structuredContent; long text is cut with a marker. */
function normalize(raw: unknown): ToolResult {
  const result: ToolResult = isToolResult(raw)
    ? raw
    : { content: [{ type: 'text', text: JSON.stringify(raw ?? null, null, 1) }], structuredContent: raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined }
  let truncated = false
  for (const part of result.content) {
    if (part.type === 'text' && part.text.length > RESULT_TEXT_CAP) {
      part.text = `${part.text.slice(0, RESULT_TEXT_CAP)}\n…[truncated: result over ${RESULT_TEXT_CAP / 1024} KB]`
      truncated = true
    }
  }
  if (truncated || (result.structuredContent && JSON.stringify(result.structuredContent).length > RESULT_TEXT_CAP)) {
    delete result.structuredContent
  }
  if (!result.structuredContent) delete result.structuredContent
  return result
}

/** A node's data (less its embedded definition, which never changes) and position, one string per id. */
function nodeFingerprints(nodes: ReadonlyArray<{ id: string; data?: Record<string, unknown>; position?: unknown }>): Map<string, string> {
  return new Map(nodes.map((n) => {
    const { definition: _def, ...data } = n.data ?? {}
    void _def
    return [n.id, JSON.stringify([data, n.position ?? null])]
  }))
}

export interface InvokeOptions {
  transport: AgentTransport
  signal?: AbortSignal
  /** Transport `node` only: the Agent node's own mode, instead of the tab's agent access. */
  mode?: AgentMode
  /** Transport `node` only: tiers allowed for the rest of the node's run (filled by its answers). */
  grants?: Set<ToolTier>
  /** Who asks within the transport (the Agent node's id), so one answer never covers another's. */
  owner?: string
}

export class AgentToolRegistry {
  private tools = new Map<string, AgentTool>()
  private queue: Promise<unknown> = Promise.resolve()
  private readBucket = new Bucket(30, 60)
  private writeBucket = new Bucket(10, 30)
  private captureBucket = new Bucket(2, 2)
  private env: ToolEnv = {}
  /** The running tool's own promise, which can outlive a timeout. */
  private settling: Promise<unknown> = Promise.resolve()
  /** What the last call created or changed, for its activity entry (set by `execute`). */
  private lastTouched: { flowId: string; nodeIds: string[] } | null = null

  register(...tools: AgentTool<never>[]) {
    for (const t of tools) {
      if (this.tools.has(t.name)) throw new Error(`Duplicate agent tool ${t.name}`)
      this.tools.set(t.name, t as unknown as AgentTool)
    }
  }

  list(): AgentTool[] {
    return [...this.tools.values()]
  }

  get(name: string): AgentTool | undefined {
    return this.tools.get(name)
  }

  setEnv(env: ToolEnv) {
    this.env = env
  }

  /** Refill the rate limits (tests; a fresh agent session). */
  resetRateLimits() {
    this.readBucket = new Bucket(30, 60)
    this.writeBucket = new Bucket(10, 30)
    this.captureBucket = new Bucket(2, 2)
  }

  /**
   * Run a tool call. Never throws: every failure is an `isError` result the agent can read.
   * An Agent node (transport `node`) passes its own `mode` and `grants` (per run), so it neither
   * needs nor uses the tab's agent access, which is for agents outside the page; Pause still stops it.
   */
  async invoke(name: string, rawInput: unknown, opts: InvokeOptions): Promise<ToolResult> {
    const agent = useAgentStore()
    const own = opts.transport === 'node' && opts.mode !== undefined && opts.grants !== undefined
    const mode: AgentMode = own ? opts.mode! : agent.mode
    const granted = (tier: ToolTier) => (own ? opts.grants!.has(tier) : agent.grants.includes(tier))
    const started = performance.now()
    const tool = this.tools.get(name)
    const input = rawInput === undefined || rawInput === null ? {} : rawInput
    const args = truncateJSON(input)

    const finish = (result: ToolResult, error?: string): ToolResult => {
      const touched = this.lastTouched
      this.lastTouched = null
      agent.record({
        ...(touched?.nodeIds.length ? { nodeIds: touched.nodeIds, flowId: touched.flowId } : {}),
        ts: Date.now(),
        tool: name,
        title: tool?.title ?? name,
        transport: opts.transport,
        args,
        ok: !result.isError,
        ms: Math.round(performance.now() - started),
        ...(error ? { error } : {}),
      })
      return result
    }
    const fail = (msg: string) => finish(textResult(msg, true), msg)

    if (!tool) return fail(`Unknown tool "${name}". Call latch_get_guide for the tool list.`)
    if (!MODE_TIERS[mode].has(tool.tier)) {
      if (own) return fail(`This Agent node may only look, so ${name} is not allowed.`)
      return fail(mode === 'off'
        ? 'Agent access is off in this LATCH tab. Ask the person to turn it on (the robot button in the header).'
        : `Agent access is read-only in this tab, so ${name} is not allowed. Ask the person to allow changes.`)
    }
    if (agent.paused) return fail('Paused by the person at the computer. Wait, or ask them to resume agent access.')

    const schemaError = validateSchema(tool.inputSchema, input)
    if (schemaError) return fail(schemaError)

    const bucket = tool.name === 'latch_capture_output' ? this.captureBucket : isMutating(tool.tier) ? this.writeBucket : this.readBucket
    const wait = bucket.take()
    if (wait > 0) return fail(`Rate limited: retry after ${wait} ms.`)

    const scope = consentScope(mode, tool.tier)
    if (scope && !(scope === 'session' && granted(tool.tier))) {
      let decision: ConsentDecision
      try {
        decision = await consentResolver({ tool: name, title: tool.title, tier: tool.tier, args, transport: opts.transport, ...(opts.owner ? { owner: opts.owner } : {}), scope, signal: opts.signal })
      } catch {
        decision = 'deny'
      }
      if (decision === 'deny') return fail(opts.signal?.aborted ? 'Cancelled by the agent.' : 'The person declined this action.')
      if (decision === 'session' && scope === 'session') {
        if (own) opts.grants!.add(tool.tier)
        else agent.grant(tool.tier)
      }
    }

    // Serialise: two agent calls never interleave inside one history entry. The queue waits for
    // the tool itself to settle, not just for a timeout, so a timed-out call can't overlap the next.
    const run = this.queue.then(() => this.execute(tool, input as Record<string, unknown>, { ...opts, mode }))
    this.queue = run.catch(() => undefined).then(() => this.settling)
    try {
      const result = await run
      return finish(result, result.isError ? (result.content[0] as { text?: string })?.text : undefined)
    } catch (e) {
      const msg = e instanceof ToolError ? e.message : `LATCH error: ${e instanceof Error ? e.message : String(e)}`
      if (!(e instanceof ToolError)) console.warn(`[agentTools] ${name} failed:`, e)
      return fail(msg)
    }
  }

  private async execute(tool: AgentTool, input: Record<string, unknown>, opts: InvokeOptions & { mode: AgentMode }): Promise<ToolResult> {
    const flows = useFlowsStore()
    const agent = useAgentStore()
    // Re-check at run time: the person may have paused agents, lowered the mode, or the agent
    // may have given up on this call while it waited for consent or in the queue. (An Agent
    // node's mode is its own, fixed for the call; its Stop aborts the signal.)
    const mode = opts.transport === 'node' ? opts.mode : agent.mode
    if (!MODE_TIERS[mode].has(tool.tier)) throw new ToolError('Agent access changed while this call waited; it was not run.')
    if (agent.paused) throw new ToolError('Paused by the person at the computer. Wait, or ask them to resume agent access.')
    if (opts.signal?.aborted) throw new ToolError('Cancelled by the agent.')

    const mutating = isMutating(tool.tier)
    this.lastTouched = null
    // Each node as it was (data and place), to find what the call created or changed: they glow on
    // the canvas and the activity entry can show them (WebMCP phase 4, visual attribution).
    let before: Map<string, string> | null = null
    const beforeFlowId = flows.activeFlow?.id
    let checkpoint: { flowId: string; snap: ReturnType<typeof createSnapshot> } | null = null
    if (mutating) {
      // A person's in-flight slider burst commits as its own undo step first.
      useFlowHistory().flushParamEdit()
      const flow = flows.activeFlow
      if (flow && tool.tier === 'edit' && tool.touchesGraph !== false) {
        if (flow.nodes.length > MAX_FLOW_NODES) throw new ToolError(`This flow has over ${MAX_FLOW_NODES} nodes; agents can't edit it.`)
        // Only graph edits: a run-tier call (Play) lets the engine write to nodes, which isn't the agent's.
        before = nodeFingerprints(flow.nodes)
        // Snapshot now, keep it only if the call changes the flow (see below).
        if (!agent.hasCheckpoint(flow.id)) checkpoint = { flowId: flow.id, snap: createSnapshot(flow.nodes, flow.edges) }
      }
    }

    const controller = new AbortController()
    const timer = tool.waitsForPerson ? undefined : setTimeout(() => controller.abort(new Error('timed out')), CALL_TIMEOUT_MS)
    const onOuterAbort = () => controller.abort(opts.signal?.reason)
    opts.signal?.addEventListener('abort', onOuterAbort, { once: true })
    try {
      const running = Promise.resolve().then(() => tool.execute(input, { transport: opts.transport, signal: controller.signal, env: this.env }))
      this.settling = running.catch(() => undefined)
      const raw = await Promise.race([
        running,
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(new ToolError(`Cancelled (${String(controller.signal.reason?.message ?? controller.signal.reason ?? 'aborted')}).`)), { once: true })
        }),
      ])
      const result = normalize(raw)
      if (mutating && !result.isError) {
        agent.noteChange()
        const now = flows.activeFlow
        if (before && now && now.id === beforeFlowId) {
          const after = nodeFingerprints(now.nodes)
          const nodeIds = [...after].filter(([id, fp]) => before.get(id) !== fp).map(([id]) => id)
          if (nodeIds.length) {
            this.lastTouched = { flowId: now.id, nodeIds }
            agent.markTouched(nodeIds)
          }
        }
        const flow = checkpoint && flows.getFlowById(checkpoint.flowId)
        if (checkpoint && flow && JSON.stringify([flow.nodes, flow.edges]) !== JSON.stringify([checkpoint.snap.nodes, checkpoint.snap.edges])) {
          agent.checkpoint(checkpoint.flowId, checkpoint.snap)
        }
      }
      return result
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onOuterAbort)
    }
  }
}
