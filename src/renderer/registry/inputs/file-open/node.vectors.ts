/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): files
 * picked with Open file… (`choose`) from the fake's disk (tests/helpers/fakeFiles.ts), read as
 * text, JSON and bytes, read again by Reload, and kept across Stop.
 *
 * Reload reads after its frame, as the app's does (it doesn't await it): the read is the next
 * frame's, so no story changes the disk in the frame after a Reload (natively the next frame's
 * events come first).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; choose?: boolean; stop?: boolean }

/** Frames in flow F; controls carry over from frame to frame. */
const story = (controls: Record<string, unknown>, frames: Frame[], inFlow = true): Step[] => {
  let now = { ...controls }
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    const net = i === 0 && inFlow ? [{ flow: 'F' }, ...(f.net ?? [])] : (f.net ?? [])
    return { inputs: f.inputs ?? {}, controls: now, net, choose: f.choose, stop: f.stop }
  })
}

const MB = 1024 * 1024

export default defineVectors({
  // A running flow has the file library loaded (the node preloads it); the native host always has it.
  prepare: () => import('browser-fs-access'),
  net: [
    // Cancelled, then a JSON file and a text one with a BOM and a bad byte; Reload reads the
    // disk again (the URL changes and the old one goes), and a file gone or unreadable shows an
    // error with the last contents still out. Across Stop the file stays open and Loaded fires again.
    story({ accept: '' }, [
      {},
      { choose: true },
      { net: [{ pick: { name: 'data.json', text: '{"b":1,"2":0,"a":[1,-0,{"c":null}],"1":"x"}' } }], controls: { accept: '.json, CSV;txt  .Md' }, choose: true },
      {},
      { net: [{ pick: { name: 'notes.txt', bytes: [0xef, 0xbb, 0xbf, 0x68, 0xff, 0x69, 0xe2, 0x82] } }], controls: { accept: 'txt' }, choose: true },
      { net: [{ disk: ['notes.txt', { text: ' \n true \t' }] }], inputs: { reload: 1 } },
      { inputs: { reload: 0 } },
      { net: [{ disk: ['notes.txt', null] }], inputs: { reload: 1 } },
      { inputs: { reload: 1 } },
      { net: [{ disk: ['notes.txt', { error: 'NotReadableError: the file is busy' }] }], inputs: { reload: 0 } },
      { inputs: { reload: 1 } },
      { inputs: { reload: 0 } },
      { stop: true },
      {},
      { net: [{ disk: ['notes.txt', { text: '[1, 2.50, "three"]' }] }], inputs: { reload: 1 } },
      { inputs: { reload: 0 } },
      { net: [{ pick: { error: 'SecurityError: blocked by policy' } }], choose: true },
      { net: [{ pick: null }], choose: true },
      {},
    ]),
    // What reads as JSON (JavaScript's \s, then JSON.parse), the size limits (text up to 16 MB,
    // bytes up to 64 MB), and a browser without handles, which can't read a file again.
    story({}, [
      { net: [{ pick: { name: 'a.json', text: ' {"a":1}' } }], choose: true },
      { net: [{ pick: { name: 'b.json', text: '-' } }], choose: true },
      { net: [{ pick: { name: 'c.json', text: '"str"' } }], choose: true },
      { net: [{ pick: { name: 'd.json', text: '12abc' } }], choose: true },
      { net: [{ pick: { name: 'e.json', text: ' null ' } }], choose: true },
      { net: [{ pick: { name: 'f.json', text: '{"__proto__":1,"b":2,"b":3,"x":1e400}' } }], choose: true },
      { net: [{ pick: { name: 'g.json', bytes: [0xef, 0xbb, 0xbf, 0x7b, 0x7d] } }], choose: true },
      { net: [{ pick: { name: 'h.txt', text: 'false.' } }], choose: true },
      { net: [{ pick: { name: 'i.txt', text: '' } }], choose: true },
      { net: [{ pick: { name: 'edge.csv', text: '1,2', size: 16 * MB } }], choose: true },
      { net: [{ pick: { name: 'big.csv', text: '1,2', size: 16 * MB + 1 } }], choose: true },
      { net: [{ pick: { name: 'huge.bin', bytes: [1, 2, 3], size: 64 * MB } }], choose: true },
      { net: [{ pick: { name: 'huger.bin', bytes: [1, 2, 3], size: 64 * MB + 1 } }], choose: true },
      { net: [{ pick: { name: 'plain.txt', text: 'no handle', handle: false } }], choose: true },
      { inputs: { reload: 1 } },
      { inputs: { reload: 0 } },
      { inputs: { reload: 1 } },
    ]),
    // A node in no flow can't open a file (the app's "this node isn't in a flow"), and Reload
    // does nothing with no file open.
    story({}, [
      { inputs: { reload: 1 } },
      { net: [{ pick: { name: 'x.txt', text: 'x' } }], choose: true },
      { inputs: { reload: 0 } },
    ], false),
  ],
})
