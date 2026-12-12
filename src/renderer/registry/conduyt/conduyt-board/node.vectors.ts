/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; t?: number; perfNow?: number; choose?: boolean }

/** Frames 0.1 s apart (unless one says), the clocks agreeing, on a scripted board. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] =>
  frames.map((f, i) => {
    const t = f.t ?? 1 + i * 0.1
    return { inputs: f.inputs ?? {}, controls: { ...controls, ...f.controls }, net: f.net ?? [], t, perfNow: f.perfNow ?? t * 1000, ...(f.choose ? { choose: true } : {}) }
  })

/** PIN_CAP bits: digital in and out, PWM, analog in. */
const D = 0b0011
const P = 0b0111
const A = 0b1011
/** An Uno-like board: pins 0–13 digital (3, 5, 6, 9, 10, 11 PWM), 14–19 analog. */
const UNO = [D, D, D, P, D, P, P, D, D, P, P, P, D, D, A, A, A, A, A, A]
const BOARD: NetEvent = {
  conduyt: {
    firmware: 'LatchTest', version: [1, 2, 3], pins: UNO, modules: ['servo', 'neopixel'],
    datastreams: [{ name: 'temp', type: 7, unit: 'C' }, { name: 'led', type: 1, writable: true }],
  },
}
const PICK: NetEvent = { serialPick: true }
const LEGACY = { legacyPins: true, inPin: '' }

export default defineVectors({
  net: [
    // Chosen and connected: what the firmware says; the built-in pins off, then on: an output
    // written on change only (its mode once), PWM clamped and rounded; the input read about 40
    // times a second (A0 is pin 0 to the SDK), digital and pull-up; a servo attached, moved and
    // moved to another pin; a strip set up and filled pixel by pixel, a shorter list repeating its
    // last colour; then the pins turned off again.
    story({ baudRate: 115200 }, [
      { choose: true, net: [PICK, BOARD] },
      {},
      {},
      { controls: LEGACY, inputs: { out: 1 } },
      { controls: LEGACY, inputs: { out: 1 } },
      { controls: LEGACY, inputs: { out: 0 } },
      { controls: { ...LEGACY, outMode: 'pwm' }, inputs: { out: 300.7 } },
      { controls: { ...LEGACY, outMode: 'pwm' }, inputs: { out: 127.5 } },
      { controls: { ...LEGACY, outPin: -1 }, inputs: { out: true } },
      { controls: { ...LEGACY, inPin: 'A0' }, net: [{ conduytPin: 0, value: 512 }] },
      { controls: { ...LEGACY, inPin: 'A0' } },
      { controls: { ...LEGACY, inPin: 'A0' }, net: [{ conduytPin: 0, value: 1023 }] },
      { controls: { ...LEGACY, inPin: '7', inMode: 'digital' }, net: [{ conduytPin: 7, value: 1 }] },
      { controls: { ...LEGACY, inPin: '7', inMode: 'pullup' } },
      { controls: { ...LEGACY, servoPin: 9 }, inputs: { angle: 45 } },
      { controls: { ...LEGACY, servoPin: 9 }, inputs: { angle: 200 } },
      { controls: { ...LEGACY, servoPin: 10 }, inputs: { angle: 200 } },
      { controls: { ...LEGACY, servoPin: -1 }, inputs: { angle: 10 } },
      { controls: { ...LEGACY, pixelPin: 6, pixelCount: 3 }, inputs: { colors: ['#ff0000', [0, 1, 0]] } },
      { controls: { ...LEGACY, pixelPin: 6, pixelCount: 3 }, inputs: { colors: ['#ff0000', [0, 1, 0]] } },
      { controls: { ...LEGACY, pixelPin: 6, pixelCount: 2 }, inputs: { colors: { r: 1, g: 2, b: 3 } } },
      { controls: { legacyPins: false } },
      {},
    ]),
    // Refusals: a pin that can't read analog (the node lists the ones that can), an output pin the
    // board refuses (shown on the Board node), cleared when a later command works.
    story({ baudRate: 115200, ...LEGACY }, [
      { choose: true, net: [PICK, BOARD, { conduytRule: { cmd: 'PIN_MODE', first: 0, nak: 'PIN_MODE_UNSUPPORTED' } }] },
      {},
      { controls: { inPin: 'A0' } },
      { controls: { inPin: 'A0' } },
      { controls: { inPin: '3' } },
      { controls: { inPin: '' }, net: [{ conduytRule: null }, { conduytRule: { cmd: 'PIN_WRITE', nak: 'INVALID_PIN' } }], inputs: { out: 1 } },
      { controls: { inPin: '' }, inputs: { out: 1 } },
      { controls: { inPin: '' }, net: [{ conduytRule: null }], inputs: { out: 0 } },
      { controls: { inPin: '' }, inputs: { out: 0 } },
    ]),
    // No board chosen (the chooser cancelled): nothing opens.
    story({}, [{ choose: true }, {}, {}]),
    // The port won't open, tried again 3 s later; a board that never answers HELLO (timed out
    // after 5 s), tried again 3 s after that and answering; the baud rate changed while
    // connected: closed, and opened again at the new rate.
    story({ baudRate: 9600 }, [
      { choose: true, net: [PICK, { serialOpenFail: 'Failed to open serial port.' }, BOARD] },
      {},
      { t: 3 },
      { t: 4.5, net: [{ serialOpenFail: null }, { conduytSilent: true }] },
      { t: 5 },
      { t: 9.9 },
      { t: 10.1 },
      { t: 13 },
      { t: 13.2, net: [{ conduytSilent: false }] },
      { t: 13.3 },
      { t: 13.4 },
      { t: 13.5, controls: { baudRate: 57600 } },
      { t: 13.6, controls: { baudRate: 57600 } },
      { t: 13.7, controls: { baudRate: 57600 } },
    ]),
    // The poll's pace, frames 10 ms apart and one answer per frame: a read every 25 ms while
    // one is answered, the newest waiting.
    story({ baudRate: 115200, legacyPins: true, inPin: 'A1' }, [
      { choose: true, net: [PICK, BOARD, { conduytPin: 1, value: 300 }] },
      ...Array.from({ length: 14 }, (_, i) => ({ t: 1.1 + i * 0.01, net: i === 0 ? [{ conduytRounds: 1 }] : [] })),
      { t: 1.25, net: [{ conduytPin: 1, value: 301 }, { conduytRounds: null }] },
      { t: 1.26 },
    ]),
    // A firmware without a servo or strip module; a write the port refuses; the board
    // unplugged (the read loop ends): every command after fails as the SDK says.
    story({ baudRate: 115200, ...LEGACY }, [
      { choose: true, net: [PICK, { conduyt: { firmware: 'Bare', pins: UNO } }] },
      {},
      { controls: { servoPin: 9 }, inputs: { angle: 30 } },
      { controls: { servoPin: 9 }, inputs: { angle: 30 } },
      { controls: { pixelPin: 6 }, inputs: { colors: '#102030' } },
      { controls: { pixelPin: 6 }, inputs: { colors: '#102030' } },
      { inputs: { out: 1 }, net: [{ serialWriteFail: 'The device has been lost.' }] },
      { inputs: { out: 0 } },
      { inputs: { out: 0 }, net: [{ serialWriteFail: null }] },
      { inputs: { out: 1 }, net: [{ serialEnd: 'NetworkError', message: 'The device has been lost.' }] },
      { inputs: { out: 0 } },
      { inputs: { out: 1 } },
    ]),
    // A close while a command waits on a silent board: the port closes when the queue runs dry
    // (the command times out) or 1.5 s on, whichever is first; then the new rate opens.
    story({ baudRate: 115200, ...LEGACY }, [
      { choose: true, net: [PICK, BOARD] },
      {},
      { inputs: { out: 1 }, net: [{ conduytSilent: true }] },
      { t: 1.4, controls: { baudRate: 9600 }, inputs: { out: 0 } },
      { t: 1.5, controls: { baudRate: 9600 } },
      { t: 2.8, controls: { baudRate: 9600 } },
      { t: 3, controls: { baudRate: 9600 }, net: [{ conduytSilent: false }] },
      { t: 3.1, controls: { baudRate: 9600 } },
      { t: 3.2, controls: { baudRate: 9600 } },
    ]),
  ],
})
