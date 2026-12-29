/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Stream
 * Decks on the scripted library (tests/helpers/fakeStreamDeck.ts). Each deck call settles before
 * the next frame, so sending colours to the keys takes a frame a key. Every frame reads
 * `performance.now()` at its own time, so the look for an already-allowed deck is timed by the
 * story, not the machine. Story n's node is `net-n` (its owner entry names it).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { preloadStreamDeck } from '@/services/hardware/streamDeck'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const flow: NetEvent = { flow: 'F' }
const OWNER = 'latch:stream-deck-owner'
const mini: NetEvent = { deckPlug: { model: 'Stream Deck Mini', keys: 6, panel: [240, 160] } }
const pedal: NetEvent = { deckPlug: { model: 'Stream Deck Pedal', keys: 3, feedback: 'none', panel: null } }
const tiny: NetEvent = { deckPlug: { model: 'Tiny', keys: 2, panel: [4, 2] } }
const cam = { $texture: 'cam' }

/** A frame of a story, its controls left out (the node has none). */
type Frame = Omit<Step, 'controls'> & { controls?: Step['controls'] }

/** Frames 0.1 s apart from 1 s, each reading `performance.now()` at its time. */
const timed = (steps: Frame[]): Step[] =>
  steps.map((s, f) => {
    const t = s.t ?? 1 + f * 0.1
    return { controls: {}, ...s, t, perfNow: s.perfNow ?? t * 1000 }
  })

const keys = (events: Array<number | [number, 'up']>): NetEvent[] =>
  events.map((k) => (typeof k === 'number' ? { deckKey: k } : { deckKey: k[0], up: true }))

export default defineVectors({
  // The library, loaded before Play as a running flow has it (the native port always does).
  prepare: async () => {
    preloadStreamDeck()
    await import('@elgato-stream-deck/webhid')
    for (let i = 0; i < 20; i++) await Promise.resolve()
  },
  net: [
    // 0. Chosen with the button; keys pressed and released (several in a frame, the last down
    // wins); more than 64 in a frame keeps the last 64 (six downs, then 64 ups: no Key Down);
    // Stop blanks the keys and the deck stays; presses made while stopped don't fire; an error.
    timed([
      { inputs: {}, net: [flow, mini] },
      { inputs: {}, net: [{ deckPick: 1 }], choose: true },
      { inputs: {}, net: keys([2]) },
      { inputs: {}, net: keys([[2, 'up']]) },
      { inputs: {}, net: keys([0, [0, 'up'], 5]) },
      { inputs: {}, net: keys([[5, 'up']]) },
      { inputs: {}, net: keys([0, 1, 2, 3, 4, 5, ...Array.from({ length: 64 }, (_, i): [number, 'up'] => [i % 6, 'up'])]) },
      { inputs: {}, stop: true, net: keys([1]) },
      { inputs: {}, net: keys([[1, 'up'], 4]) },
      { inputs: {}, net: [{ deckError: 'the deck went away' }] },
      { inputs: {} },
    ]),
    // 1. Colours on a six-key deck: one for every key, sent a key a frame; colours changed while
    // sending wait for the round to end; a short list repeats its last; 0–1 and 0–255; the same
    // colours aren't sent again; an empty list or null sends nothing; a call failing ends the
    // round with its error, and those colours aren't sent again until Stop's blank.
    timed([
      { inputs: { colors: '#ff8000' }, net: [flow, mini, { deckPick: 1 }], choose: true },
      ...Array.from({ length: 5 }, () => ({ inputs: { colors: [[255, 0, 0], [0, 0, 255]] } })),
      ...Array.from({ length: 7 }, () => ({ inputs: { colors: [[255, 0, 0], [0, 0, 255]] } })),
      ...Array.from({ length: 6 }, () => ({ inputs: { colors: [0.5, 0.25, 1] } })),
      { inputs: { colors: [] } },
      { inputs: { colors: null } },
      { inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] } },
      { inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] }, net: [{ deckFail: 'the write failed' }] },
      { inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] }, net: [{ deckFail: null }] },
      { inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] } },
      { inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] } },
      { inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] }, stop: true },
      ...Array.from({ length: 7 }, () => ({ inputs: { colors: [{ r: 1, g: 0, b: 0 }, 'nope', '#00FF00'] } })),
    ]),
    // 2. A picture over the keys: read back at the panel's size a frame or two late, flipped,
    // sent at most every 1/15 s and one send at a time; it wins over colours; after it, colours
    // are sent again, even ones sent before it; a failed send's error; a source that isn't a
    // texture.
    timed([
      { inputs: { source: cam }, net: [flow, tiny, { deckPick: 1 }, { texture: ['cam', 8, 8] }], choose: true },
      { inputs: { source: cam, colors: '#ffffff' } },
      { inputs: { source: cam } },
      { inputs: { source: cam }, t: 1.32 },
      { inputs: { source: cam }, t: 1.35 },
      { inputs: { source: cam }, t: 1.45 },
      { inputs: { source: cam }, t: 1.55 },
      { inputs: { colors: '#0000ff' }, t: 1.65 },
      { inputs: { colors: '#0000ff' }, t: 1.75 },
      { inputs: { source: cam }, t: 1.85, net: [{ deckFail: 'no room' }] },
      { inputs: { source: cam }, t: 1.95 },
      { inputs: { source: cam }, t: 2.05, net: [{ deckFail: null }] },
      { inputs: { source: 'a picture' }, t: 2.15 },
      { inputs: { colors: '#0000ff' }, t: 2.25 },
      { inputs: { colors: '#0000ff' }, t: 2.35 },
      { inputs: { colors: '#0000ff' }, t: 2.45 },
      // A picture waits while colours are being sent (its time counts from then), and 0.07 s is
      // long enough.
      { inputs: { colors: '#ff0000' }, t: 2.55 },
      { inputs: { source: cam }, t: 2.65 },
      { inputs: { source: cam }, t: 2.75 },
      { inputs: { source: cam }, t: 2.82 },
    ]),
    // 3. After a reload: the node that chose the deck last (its owner entry) reopens the one
    // deck the page may already use, without a click.
    timed([
      { inputs: {}, net: [flow, mini, { deckAllow: 1 }, { local: [OWNER, 'F:net-3'] }] },
      { inputs: {} },
      { inputs: {}, net: keys([3]) },
      { inputs: {} },
    ]),
    // 4. Not the owner: never reopens.
    timed([
      { inputs: {}, net: [flow, mini, { deckAllow: 1 }, { local: [OWNER, 'F:someone-else'] }] },
      { inputs: {} },
      { inputs: {} },
    ]),
    // 5. Two allowed decks: neither is taken (each handle closed, a frame each, the second only
    // after three seconds), and no look while that goes on; the next look waits three seconds
    // from the last.
    timed([
      { inputs: {}, net: [flow, mini, mini, { deckAllow: 1 }, { deckAllow: 2 }, { local: [OWNER, 'F:net-5'] }] },
      { inputs: {} },
      { inputs: {}, t: 4.0 },
      { inputs: {}, t: 4.1 },
      { inputs: {}, t: 4.2 },
      { inputs: {}, t: 4.3 },
      { inputs: {}, t: 4.4 },
      { inputs: {}, t: 7.0 },
      { inputs: {}, t: 7.1 },
    ]),
    // 6. The chooser cancelled (no owner written); then a deck, then another in its place: the
    // first is closed mid-round, so its next call fails and its round ends. A Pedal's keys show
    // nothing, but press; the closed deck's don't reach the node.
    timed([
      { inputs: { colors: '#ff0000' }, net: [flow, mini, pedal], choose: true },
      { inputs: { colors: '#ff0000' }, net: [{ deckPick: 1 }], choose: true },
      { inputs: { colors: '#ff0000' }, net: [{ deckPick: 2 }], choose: true },
      { inputs: { colors: '#ff0000' }, net: [{ deckKey: 2, deck: 2 }, { deckKey: 4 }] },
      { inputs: { colors: '#ff0000' }, net: [{ deckKey: 2, deck: 2, up: true }] },
      { inputs: { colors: '#ff0000' } },
    ]),
    // 7. Not in a flow: no deck, nothing looked for.
    timed([
      { inputs: { colors: '#ff0000' }, net: [mini, { deckAllow: 1 }] },
      { inputs: {} },
    ]),
  ],
})
