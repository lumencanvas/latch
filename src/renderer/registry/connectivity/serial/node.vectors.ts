/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

/** Frames on the scripted serial port, each with its inputs, events and control changes. */
const story = (controls: Record<string, unknown>, frames: Array<{ inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown> }>): Step[] =>
  frames.map((f) => ({ inputs: f.inputs ?? {}, controls: { ...controls, ...f.controls }, net: f.net ?? [] }))

const bytes = (s: string): number[] => [...new TextEncoder().encode(s)]
const hear = (s: string): NetEvent => ({ serialData: bytes(s) })
const ON = { connect: true }

export default defineVectors({
  net: [
    // The chooser cancelled (once per Connect), then a port: lines however the chunks split them,
    // CRLF or LF, numbers parsed from the front of a line; characters split across reads and
    // bytes that aren't UTF-8; Send on change only, '' re-arming it, a number sent as text.
    story({ baudRate: 115200 }, [
      {},
      { controls: ON },
      { controls: ON },
      { controls: { connect: false } },
      { controls: ON, net: [{ serialPick: true }] },
      { controls: ON, net: [hear('25.3')] },
      { controls: ON, net: [hear('\r\n26.1\r\nhello\n-4e2x\n')] },
      { controls: ON, net: [{ serialData: [0x32, 0x35, 0xc2] }, { serialData: [0xb0, 0x43, 0x0a] }] },
      { controls: ON, net: [{ serialData: [0x41, 0xff, 0xfe, 0x42, 0xf0, 0x9f] }, { serialData: [0x98, 0x80, 0x0d, 0x0a] }] },
      { controls: ON, inputs: { send: 'hello' } },
      { controls: ON, inputs: { send: 'hello' } },
      { controls: ON, inputs: { send: '' } },
      { controls: ON, inputs: { send: 'hello' } },
      { controls: ON, inputs: { send: 42 } },
      { controls: ON, inputs: { send: 'é\n' }, net: [{ serialWriteFail: 'The device has been lost.' }] },
      { controls: ON, inputs: { send: 'again' } },
      { controls: ON, inputs: { send: 'again' }, net: [{ serialWriteFail: null }, hear('ok\n')] },
      { controls: ON, inputs: { send: 0 } },
      { controls: { connect: false }, inputs: { send: 'x' } },
      { controls: { connect: false }, net: [] },
    ]),
    // Every message: a burst comes out one line every other frame; the port unplugged (a
    // NetworkError says nothing), Connect held on doesn't reopen it, off and on does; another
    // error ends it with its message.
    story({ baudRate: 9600, connect: true, deliver: 'every' }, [
      { net: [{ serialPick: true }] },
      { net: [hear('1\n2\n3\n4\n')] },
      {},
      {},
      { net: [hear('5\n'), { serialEnd: 'NetworkError', message: 'The device has been lost.' }] },
      {},
      {},
      { controls: { connect: false } },
      {},
      { net: [hear('half'), { serialEnd: 'BreakError', message: 'Break received' }] },
      {},
      { controls: { connect: false, deliver: 'latest' } },
      { controls: { deliver: 'latest' } },
      { controls: { deliver: 'latest' }, net: [hear('x\n'), { serialEnd: null }] },
      { controls: { deliver: 'latest' } },
    ]),
    // The open fails; picked again with a working port.
    story({ baudRate: 57600, connect: true }, [
      { net: [{ serialPick: true }, { serialOpenFail: 'Failed to open serial port.' }] },
      {},
      { controls: { connect: false }, net: [{ serialOpenFail: null }] },
      {},
      { net: [hear('ok\n')] },
    ]),
    // More than 64 KiB with no newline: Raw Data and the unfinished line keep the newest.
    story({ connect: true }, [
      { net: [{ serialPick: true }] },
      { net: [hear('a'.repeat(40_000))] },
      { net: [hear('b'.repeat(30_000))] },
      { net: [hear('c\n')] },
      // The cut lands inside an emoji (each is two UTF-16 units): half of one is left at the front.
      { net: [hear('d' + '😀'.repeat(32_768) + 'x')] },
      { net: [hear('e\n')] },
    ]),
  ],
})
