/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): printers on
 * the scripted Web Bluetooth (tests/helpers/fakeBluetooth.ts). Pictures are read back from the
 * recorders' canvas (tests/helpers/fakeCanvas.ts) as noise, so each print's bytes are the protocol's
 * encoding of a picture both sides make alike; how the picture itself is drawn is checked against
 * Chrome elsewhere (native/defs/canvas-pixels/printer-*). Narrow widths keep the jobs short.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const sig = (n: string) => `0000${n}-0000-1000-8000-00805f9b34fb`
const NUS = (n: string) => `6e40000${n}-b5a3-f393-e0a9-e50e24dcca9e`
type Char = { uuid: string; properties: string[] }
type Service = { uuid: string; characteristics: Char[] }
const svc = (uuid: string, characteristics: Char[]): Service => ({ uuid, characteristics })
const ch = (uuid: string, ...properties: string[]): Char => ({ uuid, properties })
const device = (id: string, name: string, services: Service[], granted = true): NetEvent => ({ bleDevice: { id, name, granted, services } })
const info = svc(sig('180a'), [ch(sig('2a29'), 'read')])

/** An ESC/POS printer on FFF0 (density first), a cat printer on AE30, an MXW01 with its data characteristic. */
const pos = device('pos', 'PT-210', [info, svc(sig('fff0'), [ch(sig('fff2'), 'write', 'writeWithoutResponse'), ch(sig('fff1'), 'notify')])])
const cat = device('cat', 'GB01', [svc(sig('ae30'), [ch(sig('ae01'), 'writeWithoutResponse'), ch(sig('ae02'), 'notify')])])
const mxw = device('mxw', 'MXW01', [svc(sig('ae30'), [ch(sig('ae01'), 'writeWithoutResponse'), ch(sig('ae02'), 'notify'), ch(sig('ae03'), 'writeWithoutResponse')])])
/** Both a cat service and Phomemo's FF00 (a LuckPrinter); a YHK on AE30; an X3, whose name points at the Nordic UART. */
const luck = device('luck', 'D1', [svc(sig('ae30'), [ch(sig('ae01'), 'write')]), svc(sig('ff00'), [ch(sig('ff02'), 'write'), ch(sig('ff03'), 'notify')])])
const yhk = device('yhk', 'YHK D346', [svc(sig('ae30'), [ch(sig('ae01'), 'write'), ch(sig('ae02'), 'notify')])])
const x3 = device('x3', 'X3 Pods', [svc(sig('ff00'), [ch(sig('ff02'), 'write')]), svc(NUS('1'), [ch(NUS('2'), 'write'), ch(NUS('3'), 'notify')])])
/** Nothing to print through; another service that takes writes (the last resort); one whose ids vary. */
const bare = device('bare', 'Mystery', [info, svc(sig('1800'), [ch(sig('2a00'), 'read', 'write')])])
const other = device('other', 'Odd', [info, svc(sig('1815'), [ch(sig('2a56'), 'writeWithoutResponse')])])
const odd = device('odd', 'Clone', [svc(sig('ffe0'), [ch(sig('ffe9'), 'write'), ch(sig('ffe4'), 'indicate')])])

/** A cat printer's flow control: `51 78 ae …`, bit 4 of the first data byte set to pause. */
const pause = (id: string, on: boolean): NetEvent => ({ bleNotify: id, char: sig('ae02'), bytes: [0x51, 0x78, 0xae, 0x01, 0x01, 0x00, on ? 0x10 : 0x00, 0x00, 0xff] })

type F = Omit<Step, 'inputs' | 'controls'> & { inputs?: Step['inputs']; controls?: Record<string, unknown> }
const base = { deviceId: 'pos', protocol: 'auto', transport: 'auto', flip: false, darkness: 50, pace: '28', width: '16', dither: 'floyd', threshold: 128, fontSize: 24, feedLines: 3 }
/** Frames 0.1 s apart from 1 s unless a frame says otherwise; controls carry over. */
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = base
  return list.map((f, i) => {
    controls = { ...controls, ...f.controls }
    return { ...f, t: f.t ?? 1 + i * 0.1, inputs: f.inputs ?? {}, controls }
  })
}
/** `n` frames of the same inputs, `dt` apart from `t`. */
const run = (n: number, t: number, inputs: Record<string, unknown> = {}, dt = 0.03): F[] =>
  Array.from({ length: n }, (_, i) => ({ t: Math.round((t + i * dt) * 1000) / 1000, inputs }))

export default defineVectors({
  net: [
    // Paired earlier, ESC/POS over FFF0: connected, the text composed ten times a second at most and
    // only when it changes, printed on a press (taken fresh) in 100-byte chunks paced 28 ms, density
    // first; a held press prints once; a feed; then flipped, darker, Atkinson, a new pace and a number
    // for text, printed again.
    story([
      { net: [pos], inputs: { text: 'hi' } },
      { inputs: { text: 'hi' } },
      { inputs: { text: 'hi there' } },
      { t: 1.25, inputs: { text: 'hi there' } },
      { t: 1.3, inputs: { text: 'hi there', print: 1 } },
      ...run(12, 1.33, { text: 'hi there', print: 1 }),
      { t: 1.8, inputs: { text: 'hi there', feed: true } },
      ...run(4, 1.83, { text: 'hi there' }),
      { t: 2, inputs: { text: 42, print: true }, controls: { flip: true, darkness: 100, dither: 'atkinson', pace: '12', feedLines: 0 } },
      ...run(14, 2.03, { text: 42 }),
    ]),
    // A cat printer: its pause notifications hold the chunks (checked every 20 ms) until it resumes;
    // Darkness sets its energy. An MXW01: picture data to its data characteristic, ordered dither,
    // and a feed in its own language.
    story([
      { net: [cat, mxw], controls: { deviceId: 'cat', dither: 'threshold', threshold: 90 }, inputs: { text: 'cat' } },
      { inputs: { text: 'cat', print: 1 } },
      ...run(3, 1.13, { text: 'cat' }),
      { t: 1.22, inputs: { text: 'cat' }, net: [pause('cat', true)] },
      ...run(4, 1.25, { text: 'cat' }, 0.01),
      { t: 1.3, inputs: { text: 'cat' }, net: [pause('cat', false)] },
      ...run(20, 1.33, { text: 'cat' }),
      { t: 2, controls: { deviceId: 'mxw', dither: 'ordered', darkness: 1 }, inputs: { text: 'mx' } },
      { t: 2.1, inputs: { text: 'mx' } },
      { t: 2.2, inputs: { text: 'mx', print: 1 } },
      ...run(16, 2.23, { text: 'mx' }),
      { t: 2.8, inputs: { text: 'mx', feed: 1 } },
      ...run(6, 2.83, { text: 'mx' }),
    ]),
    // Which language and service: Printer set by hand to LuckPrinter points Auto at FF00 first;
    // a YHK by its name; an X3 over the Nordic UART by its name; a transport set by hand that the
    // printer hasn't; a printer with no printer service (named in the error); another service that
    // takes writes as the last resort, as ESC/POS; a known service whose characteristic ids vary.
    story([
      { net: [luck, yhk, x3, bare, other, odd], controls: { deviceId: 'luck', protocol: 'luck' }, inputs: { text: 'L' } },
      { inputs: { text: 'L', print: 1 } },
      ...run(8, 1.13, { text: 'L' }),
      { t: 1.5, controls: { deviceId: 'yhk', protocol: 'auto' }, inputs: { text: 'Y' } },
      { t: 1.6, inputs: { text: 'Y', print: 1 } },
      ...run(8, 1.63, { text: 'Y' }),
      { t: 2, controls: { deviceId: 'x3' }, inputs: { text: 'X' } },
      { t: 2.1, inputs: { text: 'X', print: 1 } },
      ...run(8, 2.13, { text: 'X' }),
      { t: 2.5, controls: { transport: 'hm10' } },
      { t: 2.6 },
      { t: 2.7, controls: { deviceId: 'bare', transport: 'auto' } },
      { t: 2.8 },
      { t: 4.8 },
      { t: 4.9, controls: { deviceId: 'other' }, inputs: { text: 'O' } },
      { t: 5, inputs: { text: 'O', print: 1 } },
      ...run(8, 5.03, { text: 'O' }),
      { t: 5.4, controls: { deviceId: 'odd' }, inputs: { text: 'C' } },
      { t: 5.5, inputs: { text: 'C', print: 1 } },
      ...run(8, 5.53, { text: 'C' }),
    ]),
    // Presses that wait: one before the printer is there (not paired, then paired: printed once it
    // connects), two while it prints (the later is printed next), a feed while it prints (dropped).
    // A slow link (each GATT step 10 ms). Then the link drops mid-print, and the next press waits
    // for the reconnect, 2 s after the last try; then unbound.
    story([
      { net: [{ bleLatency: 10 }], controls: { deviceId: 'pos' }, inputs: { text: 'a', print: 1 } },
      { t: 1.1, inputs: { text: 'a' } },
      { t: 3.1, net: [pos], inputs: { text: 'b' } },
      { t: 3.15, inputs: { text: 'b', print: 1 } },
      ...run(10, 3.18, { text: 'b' }),
      { t: 3.5, inputs: { text: 'c', print: 1 } },
      { t: 3.53, inputs: { text: 'c' } },
      { t: 3.56, inputs: { text: 'd', print: 1, feed: 1 } },
      ...run(24, 3.59, { text: 'd' }),
      { t: 4.4, inputs: { text: 'e', print: 1 } },
      { t: 4.43, inputs: { text: 'e' } },
      { t: 4.46, inputs: { text: 'e' }, net: [{ bleDrop: 'pos' }] },
      ...run(4, 4.49, { text: 'e' }),
      { t: 4.7, inputs: { text: 'f', print: 1 } },
      ...run(4, 4.73, { text: 'f' }),
      { t: 6.5, inputs: { text: 'f' } },
      ...run(12, 6.53, { text: 'f' }),
      { t: 7, controls: { deviceId: '' }, inputs: { text: 'f' } },
      { t: 7.1, inputs: { text: 'f' } },
    ]),
    // The preview's Print button prints once, as the wire's trigger does; with no printer it's spent.
    story([
      { net: [pos], controls: { deviceId: '' }, inputs: { text: 'none' }, action: 'print' },
      { t: 1.1, controls: { deviceId: 'pos' }, inputs: { text: 'b' } },
      ...run(6, 1.15, { text: 'b' }),
      { t: 1.4, inputs: { text: 'button' }, action: 'print' },
      ...run(12, 1.43, { text: 'button' }),
    ]),
    // A picture: a shader's output (a render target: read ten times a second), at the print width
    // (here 24, so 18 rows from 32 × 24) with smoothing; a picture beats text; Web Bluetooth
    // refusing a write mid-print. Last, as a throw ends a story: a width the browser can't read
    // refuses the read, and the frame throws.
    story([
      { net: [{ texture: ['cam', 32, 24] }, pos], controls: { width: '24' }, inputs: { image: { $texture: 'cam' }, text: 'no' } },
      ...run(6, 1.03, { image: { $texture: 'cam' } }),
      { t: 1.3, inputs: { image: { $texture: 'cam' }, print: 1 } },
      ...run(10, 1.33, { image: { $texture: 'cam' } }),
      { t: 1.7, inputs: { image: { $texture: 'cam' }, print: 1 }, net: [{ bleFail: 'write', error: ['NetworkError', 'GATT operation failed for unknown reason.'] }] },
      ...run(6, 1.73, { image: { $texture: 'cam' } }),
      { t: 2, inputs: { image: { $texture: 'cam' } }, controls: { width: 'bogus' } },
    ]),
    // A still picture (a Webcam Snapshot's): read when it's wired and when it's uploaded again,
    // not ten times a second; a press with a new picture prints the new one. Then a texture with
    // no size: a 512 square, read ten times a second.
    story([
      { net: [{ texture: ['snap', 32, 16, 'image'] }, pos], controls: { width: '24' }, inputs: { image: { $texture: 'snap' } } },
      ...run(8, 1.03, { image: { $texture: 'snap' } }),
      { t: 1.3, inputs: { image: { $texture: 'snap' } }, net: [{ textureUpload: 'snap' }] },
      ...run(5, 1.33, { image: { $texture: 'snap' } }),
      { t: 1.5, inputs: { image: { $texture: 'snap' }, print: 1 }, net: [{ textureUpload: 'snap' }] },
      ...run(8, 1.53, { image: { $texture: 'snap' } }),
      { t: 2, inputs: { image: { $texture: 'blank' } }, net: [{ texture: ['blank', 0, 0] }] },
      ...run(6, 2.03, { image: { $texture: 'blank' } }),
    ]),
  ],
})
