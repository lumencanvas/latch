/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread and
 * bellows-voice's Singer post their kernel messages and LATCH's graph is logged. The voice's plugin
 * and the pronouncing dictionary load in the first frame's settle, so a first-frame line waits for
 * them and goes out as they land.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t }
  })
}

const say = (text: string) => ({ inputs: { text, trigger: true } })
const idle = (n: number): Frame[] => Array.from({ length: n }, () => ({}))

export default defineVectors({
  net: [
    // A line said as the voice loads, heard out to Done; then one stopped halfway.
    story({}, [say('Hello there.'), ...idle(14), say('This is a longer sentence, stopped halfway.'), ...idle(5), { inputs: { stop: true } }, ...idle(3)]),
    // Play stopped mid-line and started again; the voice swapped as it speaks; unwired.
    story({ voice: 'child', accent: 'scottish', shape: 'smile' }, [
      say('Is it 7:30 already?'), {}, {}, { stop: true }, {}, say('Yes.'), {},
      { controls: { voice: 'elder' } }, say('Again, slower.'), { controls: { rate: 0.5, pitch: 90 } }, { wired: [] }, ...idle(3),
    ]),
    // Letter-to-sound rules, then the dictionary turned on as a line is said (it waits for the
    // dictionary's load); Stop pressed before the voice is up; nothing to say; the mouth outputs
    // off and on (the probe stopped and made again); the mix changed; every breath, a pitch.
    story({ dictionary: false, accent: 'indian', voice: 'narrator-male' }, [
      { inputs: { stop: true } }, say('Where are the islands?'), {}, { ...say('The island is beautiful.'), controls: { dictionary: true } },
      say('   '), { controls: { mouth: false } }, { controls: { mouth: true, gain: 1.4, pan: -0.5 } },
      { ...say('One, two; three. Four!'), controls: { breath: 'all', pitch: 500 } }, ...idle(2),
      { ...say('Quiet now, and slow.'), controls: { breath: 'none', pitch: 20, rate: 3 } }, ...idle(2),
      { inputs: { stop: true, trigger: true, text: 'Cut, and said again.' } }, ...idle(2),
    ]),
  ],
})
