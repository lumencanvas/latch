/**
 * Conversations with a character that remembers, for the native player's memories
 * (native/crates/latch-host-data) to have again: tests/unit/vectors/memory.test.ts records what
 * each brings back.
 */

export type MemoryStep =
  /** What the person said and the reply, kept. */
  | { keep: [said: string, reply: string] }
  /** What there is for the last thing said, with everything said in this conversation. */
  | { recall: string[] }
  /** Time passes, in minutes. */
  | { wait: number }
  /** Stop, and Play again: the memory closes and is opened from what's kept. */
  | { again: true }
  /** The embedding model is loaded, or gone. */
  | { model: boolean }
  | { forget: true }

export interface MemorySession {
  name: string
  steps: MemoryStep[]
}

const long = (words: string, times: number) => Array.from({ length: times }, (_, i) => `${words} ${i}`).join(' ')

const PETS: MemoryStep[] = [
  { keep: ['My dog is called Biscuit and he loves the beach', 'What a lovely name for a dog!'] },
  { wait: 3 },
  { keep: ['Biscuit the dog chased seagulls at the beach today', 'Did he catch any?  I bet\nhe was fast.'] },
  { wait: 90 },
  { keep: ['The dog food shop was closed on Sunday', 'Oh no, poor Biscuit.'] },
  { keep: ['I play cello in an orchestra', 'Which piece are you learning?'] },
  { keep: ['hi', 'Hello again!'] },
  { keep: ['is it?', 'It is.'] },
  { wait: 60 * 30 },
  { keep: ['My sister Ana moved to Lisbon for work', 'Lisbon is beautiful in spring.'] },
]

const QUESTIONS: MemoryStep[] = [
  { recall: ['tell me about my dog Biscuit'] },
  { recall: ['tell me about my dog Biscuit', 'and the beach?'] },
  { recall: ['The dog food shop was closed on Sunday', 'what does my dog eat'] },
  { recall: ['where does my sister live now, and what is it that she does there for work?'] },
  { recall: ['nothing matches zebra'] },
  { recall: ['?!'] },
  { recall: ['cello'] },
]

export const sessions: MemorySession[] = [
  { name: 'by words', steps: [...PETS, ...QUESTIONS, { again: true }, ...QUESTIONS] },
  {
    name: 'by meaning',
    steps: [{ model: true }, ...PETS, ...QUESTIONS, { again: true }, ...QUESTIONS],
  },
  {
    name: 'the model comes and goes',
    steps: [
      ...PETS,
      { recall: ['tell me about my dog Biscuit'] },
      { model: true },
      ...QUESTIONS,
      { keep: ['Biscuit learned to swim in the lake', 'Good boy!'] },
      { model: false },
      ...QUESTIONS,
      { model: true },
      { recall: ['can my dog swim'] },
    ],
  },
  {
    name: 'said again',
    steps: [
      { keep: ['I collect old radios from the forties', 'How many do you have?'] },
      { keep: ['I collect old radios from the forties', 'How many do you have?'] },
      { wait: 2 },
      { keep: ['I collect old radios from the forties', 'How many do you have?'] },
      { recall: ['which radios do I collect'] },
      { model: true },
      { keep: ['I collect old radios from the forties', 'How many do you have?'] },
      { recall: ['which radios do I collect'] },
      { recall: ['what do I collect'] },
    ],
  },
  {
    name: 'long and odd texts',
    steps: [
      { keep: [`  ${long('the lighthouse keeper', 60)}  `, long('counts every ship', 40)] },
      { keep: [long('lighthouse storm waves', 60), 'x'.repeat(400)] },
      { keep: [long('lighthouse lamp oil', 60), '🌊'.repeat(100)] },
      { keep: ['Une lumière étoilée brille à Besançon', '  Très\u00a0jolie\u2028ville  '] },
      { keep: ['東京 タワー 灯台 見ました', ''] },
      { keep: ['İstanbul ÇARŞI lighthouse "quoted" \\ text', 'ok'] },
      { recall: ['lighthouse'] },
      { recall: ['tell me about the lighthouse storm'] },
      { recall: ['lumière étoilée'] },
      { recall: ['東京 タワー'] },
      { recall: ['istanbul çarşı'] },
      { again: true },
      { recall: ['lighthouse'] },
    ],
  },
  {
    name: 'used often, used long ago',
    steps: [
      ...Array.from({ length: 12 }, (_, i): MemoryStep[] => [
        { keep: [`garden note ${'abcdefghijkl'[i]}${i} about tomatoes`, `Row ${i} it is.`] },
        { wait: 60 * 7 },
      ]).flat(),
      { recall: ['tomatoes in the garden'] },
      { recall: ['tomatoes in the garden'] },
      { recall: ['garden note c2'] },
      { wait: 60 * 24 * 20 },
      { recall: ['tomatoes'] },
      { again: true },
      { recall: ['tomatoes'] },
      { keep: ['The tomatoes finally turned red', 'Time for sauce.'] },
      { recall: ['tomatoes'] },
    ],
  },
  { name: 'forgotten', steps: [...PETS, { forget: true }, ...QUESTIONS.slice(0, 2), { keep: ['A brand new start for my dog', 'Hello!'] }, { recall: ['my dog'] }] },
]
