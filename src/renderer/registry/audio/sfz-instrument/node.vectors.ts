/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio, where the real bellowsjs reads the .sfz and posts its kernel messages, and the
 * fake decodes WAV samples (tests/helpers/fakeDecode.ts) as the native host does. Its generated
 * grid cases are skipped (grid.test.ts `KERNEL_NODES`), so these carry it: instruments fetched by
 * URL, their samples fetched next to them one after another, decoded, and played.
 *
 * A folder picked with the button isn't recorded: no native host has a folder picker yet.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { wavFile } from '../../../../../tests/helpers/fakeDecode'

const wave = (n: number, k: number, amp = 0.8) => Array.from({ length: n }, (_, i) => Math.sin(i * k) * amp)

const SOFT = wavFile([wave(24, 0.4)], 22050)
const LOUD = wavFile([wave(16, 0.7)], 48000, { bits: 24 })
const STEREO = wavFile([wave(12, 0.3), wave(12, 0.9, 0.4)], 48000, { float: true })
const KICK = wavFile([wave(10, 1.3)], 44100, { bits: 8 })

/**
 * Inheritance (global, group, region; control's default_path, with a backslash), defines (the
 * longer name substituted first), comments, CRLF and bare CR line ends, note names, a region with
 * no sample (dropped), a curve's opcodes dropped, pan past 100, an offset with loop points past
 * it, round robins, one sample shared by three regions (fetched once), a stereo sample.
 */
const PIANO = [
  '// LATCH test piano',
  '<control> set_cc1=0',
  'default_path=samples\\',
  '#define $LO 40',
  '#define $LONOTE $LO',
  '<global> ampeg_release=0.5 volume=-3',
  '<group> lovel=0 hivel=63',
  '<region> sample=c4 soft.wav lokey=$LONOTE hikey=c4 pitch_keycenter=60 tune=-12 transpose=1',
  '<region> sample=c4 soft.wav key=d4 pan=150 offset=4 loop_mode=loop_continuous loop_start=6 loop_end=20',
  '<group> lovel=64',
  '<region> sample=c4 loud.wav lokey=c#2 hikey=B5 ampeg_attack=0.01 ampeg_sustain=150 seq_length=2 seq_position=1',
  '<region> sample=c4 soft.wav lokey=c#2 hikey=b5 seq_length=2 seq_position=2 loop_start=1 loop_end=9',
  '<region> lokey=0 // no sample: dropped',
  '<curve> curve_index=1 v000=0',
  '<region> sample=other\\stereo.wav loop_mode=loop_sustain loop_start=2 loop_end=8 amp_veltrack=50 eb4_extra=1',
].reduce((text, line, i) => text + line + (i % 3 === 0 ? '\r\n' : i % 3 === 1 ? '\n' : '\r'), '')

/**
 * One region, a one-shot. Its sample is written as a URL, but `//` starts a comment anywhere on a
 * line, so the path is `https:`: resolved against the .sfz, that's the .sfz itself.
 */
const DRUMS = '<region> sample=https://cdn.test/kick.wav key=36 loop_mode=one_shot volume=6 pan=-40'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t, net: f.net }
  })
}

const text = (n: number, body: string) => ({ respond: n, status: 200, body })
const file = (n: number, bytes: Uint8Array) => ({ respond: n, status: 200, bytes: [...bytes] })
const PIANO_URL = { url: 'https://sfz.test/piano/piano.sfz' }
const DRUMS_URL = { url: '  https://sfz.test/drums.sfz ' }
/** A .sfz at `name`, answered as fetch `n` the frame after. */
const sfz = (n: number, name: string, body: string): Frame[] => [{ controls: { url: `https://sfz.test/${name}.sfz` } }, { net: [text(n, body)] }]

export default defineVectors({
  net: [
    // The piano: its .sfz, then each sample in turn (decoded after the frame it arrives in, the
    // next fetched then), the kernel booted, the bank sent and the channel landing after the run;
    // then its mix. Played by trigger, a chord held by the gate (strings, a fraction, one out of
    // range, a null) and let go; the mix changed and clamped. The drums by URL (trimmed), and the
    // piano again (its bank already on the kernel: a voice only). Stop and Play (a new kernel: the
    // bank sent again, nothing fetched again); cleared (a folder or URL asked for); unwired.
    story(PIANO_URL, [
      {},
      { net: [text(0, PIANO)] },
      { net: [file(1, SOFT)] },
      { net: [file(2, LOUD)] },
      { net: [file(3, STEREO)] },
      {},
      {},
      { inputs: { trigger: true, note: 62, velocity: 30 } },
      { inputs: { notes: [60, 64.5, 200, '62', null], gate: true } },
      { inputs: { notes: [60, 64.5, 200, '62', null], gate: true } },
      { inputs: { notes: [60], gate: false } },
      { controls: { gain: 3, pan: -0.25 } },
      { controls: { pan: 0.5 } },
      { controls: DRUMS_URL },
      { net: [text(4, DRUMS)] },
      { net: [file(5, KICK)] },
      {},
      { inputs: { trigger: true, note: 36.4 } },
      { controls: PIANO_URL },
      { inputs: { trigger: true } },
      { stop: true },
      {},
      { inputs: { notes: ['x', 300], gate: true } },
      { controls: { url: '', file: 'piano.sfz' }, wired: [] },
      {},
    ]),
    // What bellows' reader refuses (an #include with no resolver, a number, a note, a loop mode,
    // no regions), a 404 and a failed fetch for the .sfz, a sample missing and one that isn't a
    // WAV, and a folder that's gone. Errors stay over Stop.
    story({}, [
      ...sfz(0, 'inc', '#include "keys.sfz"\n<region> sample=a.wav'),
      ...sfz(1, 'num', '<region> sample=a.wav lovel=loud'),
      ...sfz(2, 'note', '<region> sample=a.wav lokey=h2'),
      ...sfz(3, 'loop', '<region> sample=a.wav loop_mode=forever'),
      ...sfz(4, 'empty', '<group> volume=3\n<region> lokey=1'),
      { controls: { url: 'https://sfz.test/missing.sfz' } },
      { net: [{ respond: 5, status: 404, body: 'Not found' }] },
      { controls: { url: 'https://sfz.test/down.sfz' } },
      { net: [{ fail: 6, error: 'Failed to fetch' }] },
      ...sfz(7, 'gone', '<region> sample=gone.wav'),
      { net: [{ respond: 8, status: 404, body: '' }] },
      ...sfz(9, 'text', '<region> sample=notes.txt'),
      { net: [text(10, 'not audio')] },
      {},
      { controls: { url: 'folder:1' } },
      {},
      { stop: true },
      { controls: { url: 'https://sfz.test/num.sfz' } },
    ]),
    // The cache: past four, the oldest go, even one still loading; that one lands anyway and is
    // kept (asked again, it isn't fetched again; the cache holds five then). The next new one lets
    // go of the oldest two, loaded or not: asked again, one is fetched again.
    story({ url: 'https://sfz.test/a.sfz' }, [
      {},
      { controls: { url: 'https://sfz.test/b.sfz' } },
      { controls: { url: 'https://sfz.test/c.sfz' } },
      { controls: { url: 'https://sfz.test/d.sfz' } },
      { controls: { url: 'https://sfz.test/e.sfz' } },
      { net: [text(0, DRUMS), text(1, DRUMS)] },
      { net: [file(5, KICK), file(6, KICK)] },
      {},
      { controls: { url: 'https://sfz.test/a.sfz' } },
      {},
      { controls: { url: 'https://sfz.test/f.sfz' } },
      { controls: { url: 'https://sfz.test/b.sfz' } },
      { net: [text(8, DRUMS)] },
    ]),
  ],
})
