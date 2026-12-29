/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Data
 * saved as downloads (a browser that can't save in place) and in place to a file picked with
 * Choose file… (`choose`), on the fake's disk (tests/helpers/fakeFiles.ts).
 *
 * A save in place is written after its frame, as the app's is (Save doesn't await it): its calls
 * are the next frame's, so no story changes the disk in the frame after a Save (natively the next
 * frame's events come first). A download is made in the frame; Saved fires in the next either way.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; choose?: boolean; stop?: boolean }

/** Frames in flow F; inputs and controls carry over from frame to frame. */
const story = (start: { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; net?: NetEvent[] }, frames: Frame[], inFlow = true): Step[] => {
  let inputs = { ...start.inputs }
  let controls = { ...start.controls }
  return frames.map((f, i) => {
    inputs = { ...inputs, ...f.inputs }
    controls = { ...controls, ...f.controls }
    const first = i === 0 ? [...(inFlow ? [{ flow: 'F' }] : []), ...(start.net ?? [])] : []
    return { inputs, controls, net: [...first, ...(f.net ?? [])], choose: f.choose, stop: f.stop }
  })
}

const save = (data?: unknown): Frame => ({ inputs: data === undefined ? { save: 1 } : { data, save: 1 } })
const low: Frame = { inputs: { save: 0 } }

export default defineVectors({
  // A running flow has the file library loaded (the node preloads it); the native host always has it.
  prepare: () => import('browser-fs-access'),
  net: [
    // A browser that downloads: text, JSON (pretty), bytes, and each format; the name trimmed,
    // and blank is the default. Choose file… downloads at once and names the file; Data is kept
    // across Stop, so a Save with nothing wired saves the last, under the name and as the format
    // the node has now.
    story({ inputs: { data: 'hello' }, net: [{ blob: ['gif', 'image/gif', [71, 73, 70, 56, 57, 97]] }] }, [
      {},
      save(),
      low,
      { ...save({ a: 1, b: [1, 'two', null], c: {} }), controls: { fileName: '  out.json ' } },
      low,
      save(new Uint8Array([1, 2, 255])),
      low,
      { ...save({ x: [1] }), controls: { format: 'text' } },
      low,
      save(42),
      low,
      save(null),
      low,
      { ...save('str'), controls: { format: 'json', fileName: '   ' } },
      low,
      { ...save(new Uint8Array([7])), controls: { format: 'text' } },
      low,
      // A file (a recording, FFmpeg's output) is saved as it is. (As JSON it's `{}` in Chrome,
      // but happy-dom's Blob has `type` of its own, so that case isn't recorded.)
      { ...save({ $blob: 'gif' }), controls: { format: 'auto' } },
      low,
      { ...save(), controls: { format: 'text' } },
      low,
      { inputs: { data: 'chosen' }, controls: { fileName: '  pick.txt ', format: 'auto' }, choose: true },
      save(),
      low,
      { stop: true, inputs: { data: undefined } },
      save(),
      low,
      { ...save(), controls: { fileName: 'renamed.txt', format: 'json' } },
      low,
    ]),
    // Saving in place: Save does nothing but say so until a file is chosen; a cancelled picker
    // chooses nothing; then each Save reads the file and writes it, Saved fires, and a file gone
    // or locked is an error until it is back. Across Stop the file stays chosen.
    story({ inputs: { data: 'a,b' }, net: [{ inPlace: true }] }, [
      {},
      save(),
      low,
      { net: [{ savePick: null }], choose: true },
      { net: [{ savePick: 'table.csv' }], controls: { fileName: 'export.csv', format: 'text' }, choose: true },
      save('c,d'),
      low,
      { ...save(), net: [{ disk: ['table.csv', { error: 'NoModificationAllowedError: the file is locked' }] }] },
      low,
      { ...save(), net: [{ disk: ['table.csv', null] }] },
      low,
      { ...save({ rows: 2 }), net: [{ disk: ['table.csv', { text: 'old' }] }] },
      low,
      { stop: true },
      save(),
      low,
    ]),
    // Choose file… before any Data only picks the file (it keeps what it had); a cancelled one
    // picks nothing. Data then saves there. A file the picker can't write isn't chosen.
    story({ net: [{ inPlace: true }] }, [
      { net: [{ savePick: null }], choose: true },
      { net: [{ savePick: 'later.json' }], choose: true },
      {},
      save({ v: 1 }),
      low,
      { net: [{ savePick: 'ro.json' }, { disk: ['ro.json', { error: 'NoModificationAllowedError: read-only' }] }], choose: true },
      save(),
      low,
    ]),
    // A browser that downloads, Choose file… before any Data: nothing to save yet.
    story({}, [{ choose: true }, save('late'), low]),
    // A node in no flow downloads each Save and keeps nothing.
    story({}, [save('x'), low, { choose: true }, save(), low], false),
  ],
})
