/**
 * What @elgato-stream-deck/webhid sends a Stream Deck and makes of what it reads, model by model,
 * recorded by tests/unit/vectors/adapters.test.ts (`_adapters/stream-deck.json`) for the native
 * port (native/crates/latch-net/src/stream_deck/). Each model is opened on a fake USB device
 * (`openDevice`, as streamDeck.ts opens a chosen one), then driven as streamDeck.ts drives it:
 * colours per key, a whole-panel image, a blank, and key reports coming in.
 *
 * Packets are recorded as their length, first bytes and a hash. JPEG is a stand-in (the bytes
 * Chrome's canvas makes can't be matched anywhere else): its size, then the pixels as given.
 */
import type { DeckStep } from '../../../../tests/helpers/vectorFormat'

/** Every Elgato product id the library knows, and one it doesn't. */
export const productIds = [
  0x0060, 0x0063, 0x0090, 0x00b3, 0x006c, 0x008f, 0x006d, 0x0080, 0x00a5,
  0x0084, 0x0086, 0x009a, 0x00aa, 0x00b8, 0x00b9, 0x00e4, 0x00ba, 0x00c6,
  0x1234,
]

/** A panel pixel's RGBA, from its place, so a flip or a swap of channels shows. */
export const panelPixel = (x: number, y: number): [number, number, number, number] =>
  [(x * 3 + y) & 255, (y * 5 + x * 2) & 255, (x ^ y) & 255, (x + y * 7) & 255]

const report = (head: number[], ...set: Array<[number, number]>): number[] => {
  const r = new Array(48).fill(0)
  head.forEach((b, i) => { r[i] = b })
  for (const [i, b] of set) r[i] = b
  return r
}

export const steps: DeckStep[] = [
  { clear: true },
  { color: [0, 255, 0, 0] },
  { color: [1, 0, 128, 255] },
  { color: [5, 10, 20, 30] },
  // Fractions as the colour input can give them; out of range and keys a model hasn't.
  { color: [2, 127.6, 64.2, 1] },
  { color: [0, 256, 0, 0] },
  { color: [0, -1, 0, 0] },
  { color: [40, 1, 2, 3] },
  { panel: true },
  // Keys: gen2 reports start with their type (0 for keys) and 3 bytes before the keys; gen1 have
  // the keys from the first byte.
  { input: report([0, 0, 0, 1]) },
  { input: report([0, 0, 0, 1, 1]) },
  { input: report([0, 0, 0, 0, 1]) },
  { input: report([1]) },
  // An encoder pressed, the touch strip tapped: not keys.
  { input: report([3, 0, 0, 0, 1]) },
  { input: report([2, 0, 0, 1, 0, 10, 0, 20, 0]) },
  { input: report([0]) },
  { input: [0] },
  { input: report([0, 0, 0, 1]), reportId: 2 },
  { input: new Array(48).fill(1) },
  { input: report([0], [3, 1], [20, 1], [34, 1]) },
  { input: report([0]) },
]

/** The webhid wrapper pads a feature report to the length the device describes. */
export const featureLength = 31
