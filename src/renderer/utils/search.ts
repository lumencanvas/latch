/**
 * Searching a list by what someone types. Each word typed has to be in an item: anywhere in a short
 * text (a name, a tag), at the start of a word in a long one (a description). A short one is matched by
 * its letters too, so "mrg" finds Map Range and "keybord" finds Keyboard.
 */

/** Longer than this it's a sentence: nearly any few letters are in one somewhere. */
const SHORT = 40
/** And in a short one the letters have to be this close together. */
const DENSE = 0.3

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c)
/** "Range" in "Map Range", and "Socket" in "WebSocket". */
const startsWord = (text: string, i: number): boolean =>
  !isWordChar(text[i - 1]) || (/\p{Ll}/u.test(text[i - 1]) && /\p{Lu}/u.test(text[i]))

/** All of `word`'s letters are in `lower`, in order: quick, and not so for most. */
function hasLetters(word: string, lower: string): boolean {
  let at = -1
  for (const c of word) if ((at = lower.indexOf(c, at + 1)) < 0) return false
  return true
}

/**
 * Where `word`'s letters end in `text`, in order: each one further on in the same word (two letters are
 * initials: not for them), or at the start of a later one. The first starts a word. -1 when they aren't there.
 */
function lettersEnd(word: string, text: string, lower: string, at: number, from: number): number {
  if (at === word.length) return from
  let sameWord = at > 0 && word.length > 2
  for (let i = from; i < lower.length; i++) {
    if (!isWordChar(lower[i]) || startsWord(text, i)) sameWord = false
    if (lower[i] !== word[at] || !(sameWord || startsWord(text, i))) continue
    const end = lettersEnd(word, text, lower, at + 1, i + 1)
    if (end >= 0) return end
  }
  return -1
}

/** How well one word (in lower case) matches a text, or 0. */
function wordScore(word: string, text: string): number {
  const lower = text.toLowerCase()
  if (lower === word) return 9
  let inside = 0
  for (let i = lower.indexOf(word); i >= 0; i = lower.indexOf(word, i + 1)) {
    if (startsWord(text, i)) return (i === 0 ? 8 : 6) + (isWordChar(lower[i + word.length]) ? 0 : 1)
    inside = 4
  }
  if (text.length > SHORT || word.length < 2) return 0
  if (inside) return inside
  if (!hasLetters(word, lower)) return 0
  const end = lettersEnd(word, text, lower, 0, 0)
  return end < 0 || word.length / end < DENSE ? 0 : 1 + word.length / end
}

/**
 * The items `query` finds, the best first. `textsOf` gives what to look in; `weight` how much a match in
 * the i-th of them counts (1), e.g. a name over a description.
 */
export function search<T>(items: readonly T[], query: string, textsOf: (item: T) => string[], weight: (i: number) => number = () => 1): T[] {
  const phrase = query.trim().toLowerCase()
  const words = phrase.split(/\s+/).filter(Boolean)
  if (!words.length) return [...items]

  const found: { item: T; score: number }[] = []
  for (const item of items) {
    const texts = textsOf(item)
    const best = (word: string): number => Math.max(0, ...texts.map((text, i) => {
      const score = wordScore(word, text)
      // Of two that match alike, the shorter says it more.
      return score && (score - Math.min(text.length, 200) / 400) * weight(i)
    }))
    const scores = words.map(best)
    if (scores.includes(0)) continue
    const together = words.length > 1 ? best(phrase) : 0
    found.push({ item, score: scores.reduce((a, b) => a + b, 0) / words.length + together })
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.item)
}

/** Node types by name first, then id and tags, then what they say they do. */
export const searchNodes = <T extends { id: string; name: string; description: string; tags?: string[] }>(nodes: readonly T[], query: string): T[] =>
  search(nodes, query, (n) => [n.name, n.description, n.id, ...(n.tags ?? [])], (i) => (i === 0 ? 2 : i === 1 ? 1 : 1.2))
