/**
 * Character Chat's pure parts: the system prompt a card makes, the part of the conversation that
 * is sent, and a reply's clean-up. No library here: the card is already read, macros are filled by
 * the caller.
 */

/** A card's text fields (V2 and V3 `data`), all strings once upgraded. */
export interface CardText {
  name: string
  description: string
  personality: string
  scenario: string
  first_mes: string
  mes_example: string
  system_prompt: string
  post_history_instructions: string
}

export interface Turn {
  role: 'user' | 'assistant'
  content: string
  /** What was sent for it, when that differs: the person's message with what the character remembered under it. */
  sent?: string
}

/** How much of the conversation is sent, at most: the newest turns that fit. */
export const HISTORY_CHARS = 8000
/** How much lorebook text comes in when the book sets no token budget. */
export const LORE_CHARS = 2000
/** How many turns back the lorebook looks for its keys when the book doesn't say. */
export const LORE_DEPTH = 4
/** Characters per token, on the low side for English (about 4), so an estimate errs toward less history. */
export const CHARS_PER_TOKEN = 3.5
/** Tokens a chat template adds around the messages. */
const TEMPLATE_TOKENS = 64

/**
 * Tokens in `text`, on the high side: CHARS_PER_TOKEN for ASCII, but a token each for anything else
 * (Chinese, Japanese, emoji run about one character per token, often less).
 */
export function estimateTokens(text: string): number {
  let other = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) other++
  return Math.ceil((text.length - other) / CHARS_PER_TOKEN + other)
}

/**
 * How much of the conversation (characters, at most HISTORY_CHARS) fits in a model of `context`
 * tokens after the system prompt and room for a reply of `maxTokens`. An estimate by length (there
 * is no tokenizer here), so a model's own "too long" is still handled; 0 when only the last message
 * can go. Without the room kept for the reply, a long card left it a few words before the context
 * filled and the reply stopped mid-sentence.
 */
export function historyRoom(context: number, system: string, maxTokens: number): number {
  const tokens = context - maxTokens - estimateTokens(system) - TEMPLATE_TOKENS
  return Math.max(0, Math.min(HISTORY_CHARS, Math.floor(tokens * CHARS_PER_TOKEN)))
}

/** The main instruction; a card's own system prompt replaces it, and can include it as {{original}}. */
export const DEFAULT_MAIN = "Write {{char}}'s next reply in a chat with {{user}}. Stay in character."

/**
 * The system prompt: the card's main instruction, its description, personality and scenario, the
 * lorebook entries the chat brings in, how it talks, its opening line, its closing instructions,
 * and the lines Speech Actions adds (the tags it may use). Macros are left for the caller.
 */
export function systemPrompt(card: CardText, o: { lore: readonly string[]; greeting: string; actions: string }): string {
  const own = card.system_prompt.trim()
  const parts = [own ? own.replace(/\{\{\s*original\s*\}\}/gi, DEFAULT_MAIN) : DEFAULT_MAIN]
  if (card.description.trim()) parts.push(card.description.trim())
  if (card.personality.trim()) parts.push(`{{char}}'s personality: ${card.personality.trim()}`)
  if (card.scenario.trim()) parts.push(`Scenario: ${card.scenario.trim()}`)
  const lore = o.lore.map((l) => l.trim()).filter(Boolean)
  if (lore.length) parts.push(lore.join('\n'))
  const examples = card.mes_example.replace(/<START>/gi, '').trim()
  if (examples) parts.push(`How {{char}} talks:\n${examples}`)
  // Some chat templates won't start with the character's turn, so its opening line is told here.
  if (o.greeting.trim()) parts.push(`{{char}} opened the conversation with: ${o.greeting.trim()}`)
  if (card.post_history_instructions.trim()) parts.push(card.post_history_instructions.trim())
  if (o.actions.trim()) parts.push(o.actions.trim())
  return parts.join('\n\n')
}

/**
 * The turns to send, as they were sent (with what the character remembered, so earlier turns never
 * change): the newest that fit in `budget` characters (the last always goes), starting with the
 * person's turn and with turns of the same side joined, as every chat template accepts.
 */
export function turnsToSend(history: readonly Turn[], budget = HISTORY_CHARS): Turn[] {
  const kept: Turn[] = []
  let used = 0
  for (let i = history.length - 1; i >= 0; i--) {
    const t = { role: history[i].role, content: history[i].sent ?? history[i].content }
    if (kept.length && used + t.content.length > budget) break
    kept.unshift(t)
    used += t.content.length
  }
  while (kept.length && kept[0].role !== 'user') kept.shift()
  const out: Turn[] = []
  for (const t of kept) {
    const last = out[out.length - 1]
    if (last && last.role === t.role) out[out.length - 1] = { role: t.role, content: `${last.content}\n\n${t.content}` }
    else out.push(t)
  }
  return out
}

/** The text the lorebook looks for keys in: the last turns and the new message. */
export function loreScanText(history: readonly Turn[], depth = LORE_DEPTH): string {
  return history.slice(-Math.max(1, depth)).map((t) => t.content).join('\n')
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A reply as the character says it: without its name in front ("Boxy: Hi") and without a turn it
 * wrote for the person, under their name or as "User:" (small models do both). Tags stay.
 */
export function cleanReply(text: string, name: string, user: string): string {
  let t = text
  if (name.trim()) t = t.replace(new RegExp(`^\\s*${escape(name.trim())}\\s*:\\s*`, 'i'), '')
  const them = [...new Set([user.trim(), 'User'].filter(Boolean).map(escape))].join('|')
  const cut = t.search(new RegExp(`\\n\\s*(?:${them})\\s*:`, 'i'))
  if (cut >= 0) t = t.slice(0, cut)
  return t.trim()
}
