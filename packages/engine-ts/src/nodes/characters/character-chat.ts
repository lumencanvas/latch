import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { webLLMService } from '@/services/ai/WebLLMService'
import { stopChat } from '@/services/ai/chatRuns'
import { engineOf, engineState, startOnEngine } from '../../executors/chatEngines'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { DEFAULT_WEBLLM_MODEL, webllmContextTokens } from '@/registry/ai/llm/node'
import {
  cleanReply,
  historyRoom,
  loreScanText,
  systemPrompt,
  turnsToSend,
  HISTORY_CHARS,
  LORE_CHARS,
  LORE_DEPTH,
  type CardText,
  type Turn,
} from './character-chat/logic'
import { placeOfNode } from '@/services/flowOfNode'
import {
  closeMemory,
  forgetMemory,
  holdMemory,
  keepExchange,
  memoryBusy,
  memoryName,
  recallFor,
  reopenMemory,
  type MemoryHandle,
} from '@/services/ai/characterMemory'
import type { CharacterBook, CharacterCore } from '@hackbuild/character'
import declaration from '@/registry/characters/character-chat/node'

/**
 * Character Chat (1.11.0 C, plan 7.7): a conversation with a persona from a Character Card (V1–V3,
 * JSON or PNG, read by `@hackbuild/character`'s wasm core). It keeps the conversation, tags and all,
 * so a model that tags its lines for Speech Actions keeps doing it; the card's greeting is the first
 * line; {{char}} and {{user}} are filled in; lorebook entries come in when the chat mentions their
 * keys. Replies run on the LLM node's engines (this GPU, Chrome's built-in model, your endpoint).
 */

type CharacterLib = typeof import('@hackbuild/character') & { core: CharacterCore }

let loadingLib: Promise<CharacterLib> | null = null

/** The library and its wasm core (inlined, so it loads the same on the web, the desktop app and in tests). */
export function characterLib(): Promise<CharacterLib> {
  if (!loadingLib) {
    const p = Promise.all([import('@hackbuild/character'), import('@hackbuild/character/inline')]).then(async ([lib, inline]) => ({
      ...lib,
      core: await lib.loadCharacterCore({ base64: inline.CHARACTER_WASM_BASE64 }),
    }))
    loadingLib = p
    p.catch(() => {
      if (loadingLib === p) loadingLib = null
    })
  }
  return loadingLib
}

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

interface Card {
  text: CardText
  book: CharacterBook | undefined
}

interface ChatNodeState {
  source: string
  gen: number
  loading: boolean
  error: string
  card: Card | null
  /** The names the greeting and prompt were filled with. */
  user: string
  greeting: string
  history: Turn[]
  /** A reply is being written for the last turn. */
  pending: boolean
  /** The last whole reply, and Done to fire this frame (a reply ended, or the greeting arrived). */
  reply: string
  announce: boolean
  runError: string
  lib: CharacterLib | null
  /** The History output, rebuilt when the conversation changes. */
  shown: Array<{ role: string; content: string }> | null
  /** How much of the conversation is sent: halved when the model says it's too long, for this card. */
  budget: number
  /** The request being answered, to send again with less history; and how often it was. */
  request: { system: string; maxTokens: number; temperature: number; model: string } | null
  shortened: number
  /** What the last send carried: its turns' characters, and how many of them came before the last message. */
  sent: { chars: number; earlier: number }
  /** Remember: this character's memory, and what the person said for the reply being written. */
  memory: MemoryHandle | null
  said: string
  /** A recall for the request is running (its number, to drop it when overtaken); it landed, so the request goes. */
  recallGen: number
  recalling: boolean
  recallLanded: boolean
  recalled: string[]
}

/** The largest card file read (a PNG card with its picture is usually well under 5 MB). */
export const MAX_CARD_BYTES = 20 * 1024 * 1024
/** Shown while Remember can't keep or recall, because another tab has this character's memory open. */
export const MEMORY_BUSY = "Remember is paused: this character's memory is open in another tab. Close it there, then send again."

/** Times a too-long request is sent again with half the history sent, before only the last message goes. */
const MAX_SHORTEN = 3

/**
 * An engine's "the input doesn't fit": Chrome's "The input (N tokens) exceeds the model's context
 * window quota" (older: "The input is too large") or "The response size exceeded the remaining
 * available context", WebLLM's "Prompt tokens exceed context window size", llama-server's "exceeds
 * the available context size", a hosted API's "maximum context length" or "prompt is too long". Not
 * any quota or "exceeded": a full disk, a GPU buffer limit or a rate limit isn't the conversation's
 * length, and sending again with less history wouldn't help.
 */
export function tooLong(error: string): boolean {
  return /input is too (large|long)|prompt is too long|too many tokens|context (length|window)|maximum context|available context/i.test(
    error
  )
}

/** A response's body, read until it passes `max` bytes (then refused): whatever its headers say. */
async function readCapped(res: Response, max: number, tooBig: (n: number) => Error): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'))
  if (declared > max) throw tooBig(declared)
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer())
    if (all.length > max) throw tooBig(all.length)
    return all
  }
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw tooBig(size)
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const stopRun = (nodeId: string) => {
  webLLMService.interrupt(nodeId)
  stopChat(nodeId)
}

const states = defineNodeState<ChatNodeState>({
  label: 'character-chat',
  dispose: (s, nodeId) => {
    stopRun(nodeId)
    if (s.memory) closeMemory(s.memory)
  },
})

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/**
 * A card's lorebook with only text keys and content: the library keeps a number among the keys, or
 * secondary keys that aren't a list, and its matcher throws on them.
 */
function cleanBook(book: CharacterBook | undefined): CharacterBook | undefined {
  if (!book || !Array.isArray(book.entries)) return undefined
  const entries = book.entries
    .filter((e) => e && typeof e === 'object')
    .map((e) => ({ ...e, keys: strs(e.keys), secondary_keys: strs(e.secondary_keys), content: str(e.content) }))
  return { ...book, entries }
}

function cardText(data: Record<string, unknown>): CardText {
  return {
    name: str(data.name).trim() || 'Character',
    description: str(data.description),
    personality: str(data.personality),
    scenario: str(data.scenario),
    first_mes: str(data.first_mes),
    mes_example: str(data.mes_example),
    system_prompt: str(data.system_prompt),
    post_history_instructions: str(data.post_history_instructions),
  }
}

/** Back to the start: the greeting, filled with today's names, is the reply again. */
function restart(st: ChatNodeState, user: string): void {
  st.history = []
  st.pending = false
  st.request = null
  st.recallGen++
  st.recalling = false
  st.recallLanded = false
  st.recalled = []
  st.runError = ''
  st.user = user
  st.greeting = st.card && st.lib ? st.lib.fillMacros(st.card.text.first_mes, { char: st.card.text.name, user }).trim() : ''
  st.reply = st.greeting
  st.announce = Boolean(st.greeting)
  st.shown = null
}

async function load(st: ChatNodeState, source: string, user: string): Promise<void> {
  const gen = ++st.gen
  st.loading = true
  st.error = ''
  try {
    const lib = await characterLib()
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error("the file isn't in this browser's library")
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const tooBig = (n: number) => new Error(`it is over ${Math.floor(n / 1048576)} MB, more than the ${MAX_CARD_BYTES / 1048576} MB a card can be`)
    const bytes = await readCapped(res, MAX_CARD_BYTES, tooBig)
    if (gen !== st.gen) return
    const card = lib.core.upgrade(lib.core.read(bytes).card)
    const data = card.data as unknown as Record<string, unknown>
    st.lib = lib
    st.card = { text: cardText(data), book: cleanBook(card.data.character_book) }
    restart(st, user)
  } catch (e) {
    if (gen === st.gen) st.error = `Couldn't read the character card: ${e instanceof Error ? e.message : String(e)}`
  } finally {
    if (gen === st.gen) st.loading = false
  }
}

const executor = (ctx: ExecutionContext) => {
  const engine = engineOf(ctx)
  const user = ctx.str('user', 'User').trim() || 'User'
  const asset = ctx.controls.get('file')
  const source = ctx.str('url', '').trim() || (typeof asset === 'string' ? asset : '')

  let st = states.get(ctx.nodeId)
  if (!st) {
    st = {
      source: '', gen: 0, loading: false, error: '', card: null, user, greeting: '', history: [], pending: false, reply: '', announce: false, runError: '', lib: null, shown: null, budget: HISTORY_CHARS, request: null, shortened: 0, sent: { chars: 0, earlier: 0 },
      memory: null, said: '', recallGen: 0, recalling: false, recallLanded: false, recalled: [],
    }
    states.set(ctx.nodeId, st)
  }
  if (source !== st.source) {
    stopRun(ctx.nodeId)
    st.source = source
    st.card = null
    st.gen++
    st.loading = false
    st.error = ''
    st.budget = HISTORY_CHARS
    restart(st, user)
    if (source) void load(st, source, user)
  }

  // This character's memory: per node and card, open while Remember is on.
  const place = st.card ? placeOfNode(ctx.nodeId) : null
  const memName = place && st.card ? memoryName(place.flowId, place.nodeId, st.card.text.name) : ''
  if (ctx.trig('forget')) {
    if (memName) void forgetMemory(memName, st.memory)
    else if (st.memory) closeMemory(st.memory)
    st.memory = null
    st.recalled = []
  }
  st.memory = holdMemory(st.memory, ctx.controls.get('remember') === true ? memName : '')

  const state = () => (engine === 'gpu' ? webLLMService.getState(ctx.nodeId) : engineState(ctx, engine))
  let done = st.announce
  st.announce = false

  // Send the conversation for the request in hand, as much of it as the budget allows.
  const ask = (budget?: number): void => {
    const cur = st!
    const r = cur.request
    const last = cur.history[cur.history.length - 1]
    if (!r || last?.role !== 'user') return
    // On this GPU the context is known: the card and room for the reply come first.
    const room = engine === 'gpu' ? historyRoom(webllmContextTokens(r.model), r.system, r.maxTokens) : HISTORY_CHARS
    const turns = turnsToSend(cur.history, Math.min(budget ?? cur.budget, room))
    const chars = turns.reduce((n, t) => n + t.content.length, 0)
    cur.sent = { chars, earlier: chars - (last.sent ?? last.content).length }
    const messages = [{ role: 'system' as const, content: r.system }, ...turns]
    const req = { prompt: last.content, messages, maxTokens: r.maxTokens, temperature: r.temperature }
    if (engine === 'gpu') {
      void webLLMService.startGeneration(ctx.nodeId, { model: r.model, ...req })
      cur.pending = true
      return
    }
    const why = startOnEngine(ctx, engine, req)
    if (why) {
      cur.history.pop()
      cur.shown = null
      cur.runError = why
    } else cur.pending = true
  }

  // The reply being written ends: kept in the conversation (what it had, when stopped).
  const settle = () => {
    if (!st.pending) return
    const s = state()
    if (s.status === 'done') {
      const text = st.card ? cleanReply(s.text, st.card.text.name, st.user) : s.text.trim()
      st.pending = false
      st.shortened = 0
      if (text) {
        st.history.push({ role: 'assistant', content: text })
        st.shown = null
        st.reply = text
        done = true
        if (st.memory && st.said) void keepExchange(st.memory, st.said, text)
      }
    } else if (s.status === 'error' || s.status === 'unsupported') {
      st.pending = false
      const why = s.error ?? 'The reply failed'
      // The conversation doesn't fit the model: send it again with half of what went (kept smaller
      // for this card), a few times, then only the last message. Halving what went, not the budget,
      // always sends less, so a short conversation isn't sent again unchanged.
      if (st.request && tooLong(why) && st.sent.earlier > 0) {
        st.shortened++
        if (st.shortened <= MAX_SHORTEN) {
          st.budget = Math.floor(st.sent.chars / 2)
          ask()
        } else ask(0) // this once: a long message shouldn't leave later turns with no history
      } else {
        st.shortened = 0
        st.runError = tooLong(why)
          ? `${why} The character's card with only your last message is too long for this model: shorten the card, its lorebook or your message, lower Max Tokens, or use an engine with a longer context.`
          : why
      }
    }
  }

  if (ctx.trig('reset')) {
    stopRun(ctx.nodeId)
    restart(st, user)
    done = st.announce
    st.announce = false
  }
  if (ctx.trig('stop')) {
    stopRun(ctx.nodeId)
    st.recallGen++
    st.recalling = false
    st.recallLanded = false
  }
  settle()

  if (ctx.trig('send')) {
    const message = ctx.str('message').trim()
    if (!st.card || !st.lib) {
      st.runError = st.loading ? 'The card is still loading' : 'Choose a character card'
    } else if (message) {
      if (st.pending) {
        stopRun(ctx.nodeId)
        settle()
      }
      st.recallGen++
      st.recalling = false
      st.recallLanded = false
      const { card, lib } = st
      const fill = (t: string) => lib.fillMacros(t, { char: card.text.name, user: st!.user })
      st.history.push({ role: 'user', content: message })
      st.shown = null
      const book = card.book
      const depth = book?.scan_depth ?? LORE_DEPTH
      const budget = book?.token_budget ? book.token_budget * 4 : LORE_CHARS
      let lore: string[] = []
      try {
        lore = lib.activeLore(book, loreScanText(st.history, depth), { budgetChars: budget }).map((e) => e.content)
      } catch {
        // A lorebook the matcher can't read adds nothing; the chat goes on.
      }
      const system = fill(systemPrompt(card.text, { lore, greeting: st.greeting, actions: ctx.str('actions') }))
      st.request = {
        system,
        maxTokens: Math.floor(ctx.num('maxTokens', 256)),
        temperature: ctx.num('temperature', 0.8),
        model: ctx.str('model', DEFAULT_WEBLLM_MODEL) || DEFAULT_WEBLLM_MODEL,
      }
      st.shortened = 0
      st.runError = ''
      st.said = message
      if (st.memory && memoryBusy(st.memory)) st.memory = reopenMemory(st.memory) // free now?
      if (st.memory) {
        // What it remembers goes under the message, and the request goes once it's found.
        const cur = st
        const gen = cur.recallGen
        const turn = cur.history[cur.history.length - 1]
        const said = cur.history.filter((t) => t.role === 'user').map((t) => t.content)
        cur.recalling = true
        recallFor(cur.memory!, message, { previous: said[said.length - 2], inView: said })
          .then((r) => {
            if (gen !== cur.recallGen) return
            turn.sent = r.sent
            cur.recalled = r.lines
            if (cur.request) cur.request.system = `${cur.request.system}\n\n${r.note}`
          })
          .catch(() => {
            /* nothing recalled: the message goes as it is */
          })
          .finally(() => {
            if (gen !== cur.recallGen) return
            cur.recalling = false
            cur.recallLanded = true
          })
      } else ask()
    }
  }
  if (st.recallLanded) {
    st.recallLanded = false
    ask()
  }

  const s = state()
  const writing = st.recalling || (st.pending && (s.status === 'loading' || s.status === 'generating'))
  const name = st.card?.text.name ?? ''
  const text = st.pending ? cleanReply(s.text, name, st.user) : st.reply
  st.shown ??= (st.greeting ? [{ role: 'assistant' as const, content: st.greeting }, ...st.history] : st.history).map((t) => ({ role: t.role, content: t.content }))
  return new Map<string, unknown>([
    ['reply', st.reply],
    ['text', text],
    ['name', name],
    ['generating', writing],
    ['done', done ? TRIGGER : 0],
    ['history', st.shown],
    ['recalled', st.recalled],
    ['_error', st.error || st.runError || (st.memory && memoryBusy(st.memory) ? MEMORY_BUSY : null)],
  ])
}

export default defineNode({ ...declaration, executor })
