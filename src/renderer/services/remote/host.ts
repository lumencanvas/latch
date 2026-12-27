/**
 * The computer's side of a phone remote: who may join, what they see, and what they do.
 *
 * A phone that asks gets a channel of its own, and nothing about the flow until the person here lets
 * it in. Then it's sent the panel and whatever changes on it, except its own changes coming back,
 * which would pull a fader out from under the finger. What it sends is checked (share.ts) and written
 * the way the Control Panel writes it. A phone that goes quiet lets go of what it was holding.
 *
 * LATCH's window may well be hidden while someone's holding the phone, and a hidden page's timers
 * run once a second at best, so everything here goes by a worker's clock (hiddenTicker).
 */
import { useFlowsStore } from '@/stores/flows'
import { usePresetsStore } from '@/stores/presets'
import { useRuntimeStore } from '@/stores/runtime'
import { startHiddenTicker, type TickerFactory } from '@/engine/hiddenTicker'
import { joinSeal, newHalf, roomOf, type Half } from './keys'
import { Pipe } from './pipe'
import type { Relay } from './relay'
import { allowed, isPlayed, letGo, sharedPanel, type Shared } from './share'
import { addresses, AWAY_MS, BEAT_MS, type Answer, type Ask, type FromComputer, type FromPhone } from './protocol'

type Values = Record<string, unknown>

export interface RemotePhone {
  id: string
  name: string
  /** The same four digits show on the phone. */
  code: string
  state: 'asking' | 'in' | 'away'
}

export interface HostOptions {
  secret: Uint8Array<ArrayBuffer>
  relay: Relay
  /** Let phones in without asking. */
  open: () => boolean
  play: (on: boolean) => void
  changed: (phones: RemotePhone[]) => void
  /** Tests: a clock of their own. */
  clock?: TickerFactory
}

const TICKS_PER_SECOND = 60
/** Values are looked at this often, */
const LOOK_MS = 45
/** the outputs tiles show this often, */
const LIVE_MS = 125
/** and which tiles there are this often. */
const PANEL_MS = 500
/** A phone that's been away this long is forgotten; it can still come back with its token. */
const FORGET_MS = 10 * 60_000
const MAX_PHONES = 16
const MAX_ASKING = 6
/** The outputs a tile shows (ControlPanelView). */
const LIVE_OUTPUTS = ['value', 'result', 'trigger', 'display']
const LIVE_LENGTH = 300
/**
 * Presses waiting for a frame to see the ones before: about a second's worth at 60 fps. Past this,
 * only where they end up matters.
 */
const MAX_WAITING = 32

/** For telling whether a value changed: itself, or an object's contents. */
const mark = (v: unknown): unknown => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)

interface Phone extends RemotePhone {
  key: string
  half: Half
  pipe: Pipe | null
  token: string
  /** What the phone has: a value that differs from this is sent. */
  has: { panel: string; playing: string; definitions: Map<string, string>; nodes: Map<string, Map<string, unknown>>; live: Map<string, string> }
  /** When a node's control was last sent (`node\ncontrol`). */
  sentAt: Map<string, number>
  /** What lets go of what this phone holds, by node; and the flow it's in. */
  holds: Map<string, { flow: string; values: Values }>
  morphing: boolean
  /** When it went away: hearing from it after that brings it back. */
  leftAt: number
}

const nothing = (): Phone['has'] => ({ panel: '', playing: '', definitions: new Map(), nodes: new Map(), live: new Map() })

export class RemoteHost {
  private readonly phones = new Map<string, Phone>()
  /** Presses waiting for the ones before them to be seen, by node. */
  private readonly presses = new Map<string, { frame: number; waiting: Array<{ flow: string; values: Values }> }>()
  private room = ''
  private stops: Array<() => void> = []
  private shownFlow: string | undefined
  private beatAt = 0
  private lookAt = 0
  private panelAt = 0
  private liveAt = 0
  private stopped = false

  constructor(private readonly o: HostOptions) {}

  async start(): Promise<void> {
    this.room = await roomOf(this.o.secret)
    const join = await joinSeal(this.o.secret)
    if (this.stopped) return
    this.stops.push(
      this.o.relay.listen(addresses.ask(this.room), (bytes) => {
        void join.open(bytes).then((ask) => this.asked(ask as Ask, join.seal), () => {})
      }),
      this.o.relay.listen(addresses.up(this.room, '*'), (bytes, address) => {
        void this.phones.get(address.slice(address.lastIndexOf('/') + 1))?.pipe?.receive(bytes)
      }),
      (this.o.clock ?? startHiddenTicker)(TICKS_PER_SECOND, () => this.tick()),
    )
  }

  private tick(): void {
    if (this.stopped) return
    const now = Date.now()
    this.nextPresses()
    if (now - this.beatAt >= BEAT_MS) {
      this.beatAt = now
      this.beat(now)
    }
    if (now - this.lookAt >= LOOK_MS) {
      this.lookAt = now
      this.look(now)
    }
    for (const p of this.phones.values()) p.pipe?.tick()
  }

  /** Turn the remote off: every phone lets go and is told. */
  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    for (const s of this.stops) s()
    await Promise.all([...this.phones.values()].map(async (p) => {
      this.release(p)
      this.tell(p, null, { t: 'state', state: 'out' })
      await p.pipe?.flushed()
      p.pipe?.close()
    }))
    this.phones.clear()
    // Nothing is left to take turns: what was let go of goes in now.
    for (const [nodeId, { waiting }] of this.presses) {
      for (const w of waiting) this.write(w.flow, nodeId, w.values)
    }
    this.presses.clear()
    this.o.relay.close()
    this.report()
  }

  allow(id: string): void {
    const p = this.phones.get(id)
    if (p?.state !== 'asking' || !p.pipe) return
    p.state = 'in'
    p.has = nothing()
    this.tell(p, null, { t: 'state', state: 'in', token: p.token })
    this.panelAt = 0
    this.report()
  }

  /** Say no to a phone that asks, or put one out. */
  remove(id: string): void {
    const p = this.phones.get(id)
    if (!p) return
    this.putOut(p)
    this.report()
  }

  private putOut(p: Phone): void {
    this.release(p)
    this.phones.delete(p.id)
    this.tell(p, null, { t: 'state', state: 'out' })
    void p.pipe?.flushed().then(() => p.pipe?.close())
  }

  /** Let in every phone that's waiting (phones were just let in without asking). */
  allowAll(): void {
    for (const p of [...this.phones.values()]) this.allow(p.id)
  }

  // ── Joining ─────────────────────────────────────────────────────────────────────────────────────

  private async asked(ask: Ask, seal: (v: unknown) => Promise<Uint8Array<ArrayBuffer>>): Promise<void> {
    if (this.stopped || typeof ask?.id !== 'string' || !/^[\w-]{8,32}$/.test(ask.id) || typeof ask.key !== 'string') return
    const answer = async (half: Half) => {
      const bytes = await seal({ key: half.publicKey } satisfies Answer)
      if (!this.stopped) this.o.relay.send(addresses.answer(this.room, ask.id), bytes)
    }
    const known = this.phones.get(ask.id)
    if (known) {
      // Asked again before our answer got there. Someone else's key under this id gets nothing.
      if (known.key === ask.key) await answer(known.half)
      return
    }
    const all = [...this.phones.values()]
    if (all.length >= MAX_PHONES || all.filter((p) => p.state === 'asking').length >= MAX_ASKING) return
    const half = await newHalf()
    if (this.phones.has(ask.id)) return
    const phone: Phone = {
      id: ask.id, key: ask.key, half, code: '', state: 'asking', pipe: null, morphing: false, leftAt: 0,
      name: (typeof ask.name === 'string' ? ask.name : '').replace(/[^\p{L}\p{N} .,'’()·-]/gu, '').trim().slice(0, 40) || 'A phone',
      token: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''),
      has: nothing(), sentAt: new Map(), holds: new Map(),
    }
    this.phones.set(ask.id, phone)
    try {
      const channel = await half.finish(ask.key, this.o.secret, 'computer')
      phone.code = channel.code
      phone.pipe = new Pipe({
        channel,
        send: (bytes) => this.o.relay.send(addresses.down(this.room, phone.id), bytes),
        take: (m) => this.take(phone, m as FromPhone),
      })
    } catch {
      this.phones.delete(ask.id) // not a key
      return
    }
    await answer(half)
  }

  private take(p: Phone, m: FromPhone): void {
    if (this.stopped || !this.phones.has(p.id) || !m || typeof m !== 'object') return
    if (m.t === 'hello') {
      // It was in before: the page was reloaded, or the phone slept too long.
      const before = typeof m.token === 'string' ? [...this.phones.values()].find((q) => q !== p && q.state !== 'asking' && q.token === m.token) : undefined
      if (before) {
        // Told, in case it's still there: a tab that was duplicated has the token too, and the two
        // would otherwise take turns at finding the computer gone.
        this.putOut(before)
        p.token = before.token
      }
      if (before || this.o.open()) return this.allow(p.id)
      this.tell(p, null, { t: 'state', state: 'waiting' })
      return this.report()
    }
    if (m.t === 'bye') {
      this.release(p)
      if (p.state === 'asking') this.phones.delete(p.id)
      else {
        p.state = 'away'
        p.leftAt = Date.now()
      }
      return this.report()
    }
    if (p.state === 'asking') return
    if (m.t === 'play') return this.o.play(m.on === true)
    const flow = useFlowsStore().activeFlow
    if (!flow || m.flow !== flow.id) return
    const presets = usePresetsStore()
    switch (m.t) {
      case 'set':
        return this.set(p, m.flow, String(m.node), m.values)
      case 'scene':
        presets.recallScene(String(m.id))
        return
      case 'morph':
        if (typeof m.amount !== 'number' || !(m.amount >= 0 && m.amount <= 1)) return
        p.morphing = true
        return presets.morph(String(m.a), String(m.b), m.amount)
      case 'morphed':
        p.morphing = false
        return presets.releaseMorph(true)
    }
  }

  // ── What a phone does ───────────────────────────────────────────────────────────────────────────

  private set(p: Phone, flow: string, nodeId: string, sent: unknown): void {
    const flows = useFlowsStore()
    const values = allowed(flow, nodeId, sent)
    const has = p.has.nodes.get(nodeId)
    if (!has || !sent || typeof sent !== 'object') return
    for (const [id, v] of Object.entries(sent)) {
      if (!has.has(id) && !(id in values)) continue
      // It shows what it sent. If something from here crossed that on the way, it may show ours
      // instead: forget what it has, and it's told.
      const crossed = Date.now() - (p.sentAt.get(`${nodeId}\n${id}`) ?? 0) < AWAY_MS / 4
      if (crossed) has.delete(id)
      else has.set(id, mark(v))
    }
    if (!Object.keys(values).length) return
    const type = String(flows.activeFlow?.nodes.find((n) => n.id === nodeId)?.data?.nodeType)
    if (!Object.keys(values).some((id) => isPlayed(type, id))) return flows.updateNodeData(nodeId, values)
    const release = letGo(type, values)
    if (release) p.holds.set(nodeId, { flow, values: release })
    else if (['value', 'gate', 'interactive'].some((id) => id in values)) p.holds.delete(nodeId)
    this.press(flow, nodeId, values)
  }

  /**
   * Write a press, a release or a key. They can arrive together, after a gap in the network: each is
   * held until a frame has seen it, or a tap's press and release would leave no trace.
   */
  private press(flow: string, nodeId: string, values: Values): void {
    const before = this.presses.get(nodeId)
    if (!before) {
      this.presses.set(nodeId, { frame: useRuntimeStore().frameCount, waiting: [] })
      return this.write(flow, nodeId, values)
    }
    const { waiting } = before
    waiting.push({ flow, values })
    if (waiting.length > MAX_WAITING) {
      const [a, b] = waiting.splice(0, 2)
      waiting.unshift({ flow: b.flow, values: { ...a.values, ...b.values } })
    }
  }

  /** Each node's next press, once a whole frame has run since the last (the count moves at a frame's end). */
  private nextPresses(): void {
    const runtime = useRuntimeStore()
    for (const [nodeId, p] of this.presses) {
      if (runtime.isRunning && runtime.frameCount < p.frame + 2) continue
      const next = p.waiting.shift()
      if (!next) {
        this.presses.delete(nodeId)
        continue
      }
      p.frame = runtime.frameCount
      this.write(next.flow, nodeId, next.values)
    }
  }

  private write(flow: string, nodeId: string, values: Values): void {
    const flows = useFlowsStore()
    // The open flow through the panel's own way in, as everything else that watches it expects.
    if (flows.activeFlow?.id === flow) flows.updateNodeData(nodeId, values)
    else flows.updateNodeDataInFlow(flow, nodeId, values)
  }

  /** Let go of everything a phone holds. */
  private release(p: Phone): void {
    for (const [nodeId, { flow, values }] of p.holds) this.press(flow, nodeId, values)
    p.holds.clear()
    if (p.morphing) usePresetsStore().releaseMorph(true)
    p.morphing = false
  }

  // ── What a phone sees ───────────────────────────────────────────────────────────────────────────

  private tell(p: Phone, key: string | null, m: FromComputer): void {
    p.pipe?.put(key, m)
  }

  private report(): void {
    this.o.changed([...this.phones.values()].filter((p) => p.code).map(({ id, name, code, state }) => ({ id, name, code, state })))
  }

  private beat(now: number): void {
    let changed = false
    for (const p of [...this.phones.values()]) {
      const silent = now - (p.pipe?.heardAt ?? now)
      if (silent < AWAY_MS) {
        p.pipe?.beat()
        continue
      }
      if (p.state === 'asking' || silent > FORGET_MS) {
        this.release(p)
        p.pipe?.close()
        this.phones.delete(p.id)
        changed = true
      } else if (p.state === 'in') {
        this.release(p)
        p.state = 'away'
        p.leftAt = now
        changed = true
      }
    }
    if (changed) this.report()
  }

  private look(now: number): void {
    for (const p of this.phones.values()) {
      if (p.state !== 'away' || (p.pipe?.heardAt ?? 0) <= p.leftAt) continue
      p.state = 'in' // back; what changed meanwhile is sent below
      this.report()
    }
    const phones = [...this.phones.values()].filter((p) => p.state === 'in')
    if (!phones.length) return
    const shared = sharedPanel()
    const panel = now - this.panelAt >= PANEL_MS || shared?.panel.flow !== this.shownFlow
    const live = now - this.liveAt >= LIVE_MS
    if (panel) this.panelAt = now
    if (live) this.liveAt = now
    this.shownFlow = shared?.panel.flow
    for (const p of phones) {
      if (panel) this.showPanel(p, shared)
      this.showValues(p, shared, now)
      if (live) this.showLive(p, shared)
      // A tile that's gone from the panel can't be let go of from the phone any more.
      for (const [nodeId, hold] of p.holds) {
        if (shared?.panel.flow === hold.flow && shared.nodes.has(nodeId)) continue
        p.holds.delete(nodeId)
        this.press(hold.flow, nodeId, hold.values)
      }
    }
  }

  private showPanel(p: Phone, shared: Shared | null): void {
    const panel = JSON.stringify(shared?.panel ?? null)
    for (const [type, definition] of shared?.definitions ?? []) {
      const m = JSON.stringify(definition)
      if (p.has.definitions.get(type) === m) continue
      p.has.definitions.set(type, m)
      this.tell(p, `definition:${type}`, { t: 'definition', definition })
    }
    for (const [id, node] of shared?.nodes ?? []) {
      if (p.has.nodes.has(id)) continue
      p.has.nodes.set(id, new Map(Object.entries(node.data).map(([c, v]) => [c, mark(v)])))
      this.tell(p, `node:${id}`, { t: 'node', node })
    }
    for (const id of [...p.has.nodes.keys()]) {
      if (shared?.nodes.has(id)) continue
      p.has.nodes.delete(id)
      p.has.live.delete(id)
    }
    if (p.has.panel === panel) return
    p.has.panel = panel
    this.tell(p, 'panel', { t: 'panel', panel: shared?.panel ?? null })
  }

  private showValues(p: Phone, shared: Shared | null, now: number): void {
    for (const [id, node] of shared?.nodes ?? []) {
      const has = p.has.nodes.get(id)
      // While presses wait for their frames, what's here is behind what the phone has.
      if (!has || this.presses.has(id)) continue
      for (const [control, value] of Object.entries(node.data)) {
        const m = mark(value)
        if (has.has(control) && Object.is(has.get(control), m)) continue
        has.set(control, m)
        p.sentAt.set(`${id}\n${control}`, now)
        this.tell(p, `value:${id}:${control}`, { t: 'value', node: id, control, value })
      }
    }
  }

  private showLive(p: Phone, shared: Shared | null): void {
    const runtime = useRuntimeStore()
    const playing = { on: runtime.isRunning, fps: runtime.isRunning ? Math.round(runtime.fps) : 0 }
    const state = JSON.stringify(playing)
    if (p.has.playing !== state) {
      p.has.playing = state
      this.tell(p, 'playing', { t: 'playing', ...playing })
    }
    for (const id of shared?.nodes.keys() ?? []) {
      const outputs = runtime.nodeMetrics.peek(id)
      const values: Values = {}
      for (const o of LIVE_OUTPUTS) {
        const v = outputs?.[o]
        if (typeof v === 'number') values[o] = Number.isFinite(v) ? Number(v.toPrecision(6)) : String(v)
        else if (typeof v === 'boolean') values[o] = v
        else if (v !== undefined && v !== null) values[o] = String(v).slice(0, LIVE_LENGTH)
      }
      const m = JSON.stringify(values)
      if ((p.has.live.get(id) ?? '{}') === m) continue
      p.has.live.set(id, m)
      this.tell(p, `live:${id}`, { t: 'live', node: id, values })
    }
  }
}
