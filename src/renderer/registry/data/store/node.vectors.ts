/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Store over
 * the scripted table (`db.store`, tests/helpers/fakeNet.ts), which answers each read before the
 * next frame, as IndexedDB answers after the frame. Writes reach the table 200 ms after the first
 * unsaved change (the story's timers keep frame time) and on Stop. Left out of the generated grid
 * (`NO_GRID`): the grid's timers are the page's, which never fire within a case, while its frame
 * times jump seconds.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const flow = { flow: 'F' }
const F = (key: string) => `F\u001f${key}`
const ALL = (key: string) => `*\u001f${key}`
const cam = { $texture: 'cam' }

/** `n` lists, each holding the next, around a 1: the innermost `n - 1` deep (kept to 32 deep). */
const nest = (n: number): unknown => (n === 0 ? 1 : [nest(n - 1)])

/** Frames 0.1 ms apart from time 1, each giving its Name (All flows): no write waits long enough to land. */
const names = (keys: string[], first: Partial<Step> = {}): Step[] =>
  keys.map((key, f) => ({ inputs: {}, controls: { key, scope: 'all' }, t: 1 + f * 0.0001, ...(f === 0 ? first : {}) }))

export default defineVectors({
  net: [
    // Set wired: read (none there), remembered on Set's edge, written 200 ms later; Set with no
    // Value writes nothing; Read Again finds what was written (Changed, a new version); Clear;
    // a write still waiting is made on Stop, and the value outlives Stop (the module keeps it).
    [
      { inputs: {}, controls: { key: 'score' }, net: [flow] },
      { inputs: {}, controls: { key: 'score' } },
      { inputs: { value: 42, set: 1 }, controls: { key: 'score' } },
      { inputs: { value: 42, set: 0 }, controls: { key: 'score' } },
      { inputs: { value: 42, set: 0 }, controls: { key: 'score' } },
      { inputs: { set: 1 }, controls: { key: 'score' } },
      { inputs: { set: 0, get: 1 }, controls: { key: 'score' } },
      { inputs: { set: 0, get: 0 }, controls: { key: 'score' } },
      { inputs: { set: 0, clear: 1 }, controls: { key: 'score' } },
      { inputs: { set: 0, clear: 0, get: 1 }, controls: { key: 'score' } },
      { inputs: { value: 5, set: 1, clear: 0 }, controls: { key: 'score' }, t: 2.0 },
      { inputs: { value: 5, set: 0 }, controls: { key: 'score' }, t: 2.05, stop: true },
      { inputs: {}, controls: { key: 'score' }, t: 2.1 },
      { inputs: { clear: 1, get: 1 }, controls: { key: 'score' }, t: 2.2 },
    ],
    // Set unwired: a row from before is read; the first Value after loading is only a baseline (an
    // upstream Counter starting over at 0 doesn't overwrite it); each change after is written;
    // null is no value; what can't be kept says so, until a value that can.
    [
      { inputs: { value: 0 }, controls: { key: 'count' }, net: [flow, { storeRow: [F('count'), 7] }, { texture: ['cam', 4, 4] }] },
      { inputs: { value: 0 }, controls: { key: 'count' } },
      { inputs: { value: 0 }, controls: { key: 'count' } },
      { inputs: { value: 1 }, controls: { key: 'count' } },
      { inputs: { value: 1 }, controls: { key: 'count' } },
      { inputs: { value: null }, controls: { key: 'count' } },
      { inputs: { value: 1 }, controls: { key: 'count' } },
      { inputs: { value: '1' }, controls: { key: 'count' } },
      { inputs: { value: [1, 2] }, controls: { key: 'count' } },
      { inputs: { value: [1, 2] }, controls: { key: 'count' } },
      { inputs: { value: { a: [1, { b: null }], c: 'x' } }, controls: { key: 'count' } },
      { inputs: { value: cam }, controls: { key: 'count' } },
      { inputs: { value: [1, undefined] }, controls: { key: 'count' } },
      { inputs: { value: true }, controls: { key: 'count' } },
      { inputs: { value: new Uint8Array([1, 2, 3]) }, controls: { key: 'count' } },
      { inputs: { value: new Float32Array([0.5]) }, controls: { key: 'count' } },
      // As deep as can be kept (one deeper can't be recorded: store_values.rs's unit tests).
      { inputs: { value: nest(33) }, controls: { key: 'count' } },
      { inputs: { value: -0 }, controls: { key: 'count' } },
      { inputs: { value: NaN }, controls: { key: 'count' } },
      { inputs: { value: NaN }, controls: { key: 'count' } },
      // A new Name starts over: what Value holds once it has been read is its baseline, whatever
      // Value held while reading.
      { inputs: { value: 50 }, controls: { key: 'count2' } },
      { inputs: { value: 51 }, controls: { key: 'count2' } },
      { inputs: { value: 52 }, controls: { key: 'count2' } },
    ],
    // Names and scopes: All flows; a wired empty Name keeps the typed one; a new Name starts over
    // (its own version, no Changed); no Name at all is "my-value"; a typed number is its text;
    // anything but "all" is this flow (b holds 1 only under All flows); then a Name the table
    // holds under All flows.
    [
      { inputs: {}, controls: { key: 'a', scope: 'all' }, net: [flow, { storeRow: [ALL('n'), 'there'] }] },
      { inputs: { key: '' }, controls: { key: 'a', scope: 'all' } },
      { inputs: { key: ' b ' }, controls: { key: 'a', scope: 'all' } },
      { inputs: { key: ' b ', value: 1, set: 1 }, controls: { key: 'a', scope: 'all' } },
      { inputs: {}, controls: { key: '', scope: 'all' } },
      { inputs: {}, controls: { key: 7, scope: 'all' } },
      { inputs: {}, controls: { key: 'a', scope: 'flow' } },
      { inputs: {}, controls: { key: ' b ', scope: 'ALL' } },
      { inputs: {}, controls: { key: 'a', scope: null } },
      { inputs: { key: ' b ' }, controls: { key: 'a', scope: 'all' } },
      { inputs: {}, controls: { key: 'n', scope: 'all' } },
      { inputs: {}, controls: { key: 'n', scope: 'all' } },
    ],
    // Not in a flow (the flows store not reached): This flow has nowhere to keep a value; All
    // flows still does.
    [
      { inputs: { value: 1, set: 1 }, controls: { key: 'x' } },
      { inputs: { value: 1, set: 0 }, controls: { key: 'x', scope: 'all' } },
      { inputs: { value: 2, set: 1 }, controls: { key: 'x', scope: 'all' } },
    ],
    // No database (private mode): reads fail and the value lasts for the session; Read Again keeps
    // it. Then a row changed or removed under a Store (another window): Read Again finds it, and a
    // row gone is no Changed.
    [
      { inputs: {}, controls: { key: 'p' }, net: [flow, { storeOff: true }] },
      { inputs: {}, controls: { key: 'p' } },
      { inputs: { value: 3, set: 1 }, controls: { key: 'p' } },
      // Read Again while the write waits does nothing; once it's made (and failed), it reads.
      { inputs: { value: 3, set: 0, get: 1 }, controls: { key: 'p' } },
      { inputs: { get: 0 }, controls: { key: 'p' } },
      { inputs: { get: 1 }, controls: { key: 'p' } },
      { inputs: { get: 0 }, controls: { key: 'p' } },
    ],
    [
      { inputs: {}, controls: { key: 'q' }, net: [flow, { storeRow: [F('q'), 1] }] },
      { inputs: {}, controls: { key: 'q' }, net: [{ storeRow: [F('q'), 2] }] },
      { inputs: { get: 1 }, controls: { key: 'q' } },
      { inputs: { get: 0 }, controls: { key: 'q' }, net: [{ storeRow: [F('q')] }] },
      { inputs: { get: 1 }, controls: { key: 'q' } },
      { inputs: { get: 0 }, controls: { key: 'q' } },
      // A read takes the row as it stood when asked, not as it stands when the answer comes.
      { inputs: { get: 1 }, controls: { key: 'q' }, net: [{ storeRow: [F('q'), 3] }] },
      { inputs: { get: 0 }, controls: { key: 'q' }, net: [{ storeRow: [F('q'), 4] }] },
      { inputs: { get: 1 }, controls: { key: 'q' } },
      { inputs: { get: 0 }, controls: { key: 'q' } },
    ],
    // A value changing every frame (Set unwired) is written 200 ms after its first change, then
    // again 200 ms after the next, the latest each time; Stop writes what's left.
    [
      { inputs: { value: 0 }, controls: { key: 'lfo' }, net: [flow], t: 1 },
      { inputs: { value: 0 }, controls: { key: 'lfo' }, t: 1.05 },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => ({ inputs: { value: v }, controls: { key: 'lfo' }, t: 1.05 + v * 0.05 })),
      { inputs: { value: 11 }, controls: { key: 'lfo' }, t: 1.6, stop: true },
      { inputs: { value: 11 }, controls: { key: 'lfo' }, t: 1.7 },
    ],
    // Five hundred names kept: a 501st drops the least recently used not waiting to be written
    // (the first name's write is waiting; k0 was just read again), so k1 is read again while k0
    // and the first are still there. Then the write lands.
    [
      ...names(['w'], { inputs: { value: 1, set: 1 }, net: [flow] }),
      ...names(Array.from({ length: 499 }, (_, i) => `k${i}`)).map((s, f) => ({ ...s, t: 1.0001 + f * 0.0001 })),
      ...names(['k0', 'k499', 'k0', 'k1', 'w']).map((s, f) => ({ ...s, t: 1.05 + f * 0.0001 })),
      { inputs: {}, controls: { key: 'w', scope: 'all' }, t: 1.3 },
    ],
  ],
})
