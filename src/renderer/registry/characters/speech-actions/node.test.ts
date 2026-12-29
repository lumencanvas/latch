import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import spec, { loadAct, moodsOf, DEFAULT_MOODS } from '@latch/engine-ts/nodes/characters/speech-actions'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

/** Boxy's expressions (public/samples/avatar-demo.vrm): one mood among mouth shapes and blinks. */
const BOXY = ['happy', 'aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'blinkLeft', 'blinkRight', 'neutral']
/** The robot's clips (public/samples/robot.glb), as the Avatar's Clips gives them. */
const ROBOT = ['Idle', 'Walk', 'Run', 'Dance', 'Wave', 'Yes', 'No', 'Sitting', 'Standing', 'ThumbsUp', 'Jump', 'Death', 'Punch']

let n = 0
const frame = (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, nodeId = `sa${n}`) => runNode(spec, { nodeId, inputs, controls })

beforeAll(async () => {
  await loadAct()
})
beforeEach(() => {
  resetNodeState()
  n++
})

describe('Speech Actions', () => {
  it('takes the tags out of a whole reply and fires them as it arrives (no voice wired)', async () => {
    const out = await frame({ text: '[happy] Hello there! *waves* How are you?', clips: ROBOT })
    expect(out.get('say')).toBe('Hello there! How are you?')
    expect(out.get('ready')).toBe(1)
    expect(out.get('mood')).toBe('happy')
    expect(out.get('amount')).toBeGreaterThan(0.5)
    expect(out.get('gesture')).toBe('Wave')
    expect(out.get('gestureFired')).toBe(1)
    expect(out.get('cues')).toEqual([
      { at: 0, kind: 'mood', name: 'happy' },
      { at: 13, kind: 'gesture', name: 'wave' },
    ])
    const next = await frame({ text: '[happy] Hello there! *waves* How are you?', clips: ROBOT })
    expect(next.get('ready')).toBe(0) // once per reply
    expect(next.get('gestureFired')).toBe(0)
    expect(next.get('gesture')).toBe('Wave') // still the last one played
  })

  it('follows the voice: each cue fires when Spoken reaches it', async () => {
    const id = `voice${n}`
    const text = '[happy] Hi! Nice to see you. *waves* Bye.'
    let out = await frame({ text, spoken: 0, clips: ROBOT }, {}, id)
    const say = String(out.get('say'))
    expect(say).toBe('Hi! Nice to see you. Bye.')
    expect(out.get('mood')).toBe('happy') // at 0: reached as soon as the voice starts
    expect(out.get('gestureFired')).toBe(0)
    out = await frame({ text, spoken: say.indexOf('Bye') - 1, clips: ROBOT }, {}, id)
    expect(out.get('gestureFired')).toBe(0)
    out = await frame({ text, spoken: say.indexOf('Bye'), clips: ROBOT }, {}, id)
    expect(out.get('gestureFired')).toBe(1)
    expect(out.get('gesture')).toBe('Wave')
  })

  it("streams with the LLM: Say grows, Ready fires on Done, and a voice still on the last reply doesn't fire this one's cues", async () => {
    const id = `stream${n}`
    const chunks = ['[sad] I', '[sad] I lost my *shrug', '[sad] I lost my *shrugs* keys.']
    let out = await frame({ text: chunks[0], done: 0, spoken: 30, clips: ROBOT }, {}, id) // the voice is at 30 of the last reply
    expect(out.get('say')).toBe('I')
    out = await frame({ text: chunks[1], done: 0, spoken: 35, clips: ROBOT }, {}, id)
    expect(out.get('say')).toBe('I lost my ')
    expect(out.get('ready')).toBe(0)
    out = await frame({ text: chunks[2], done: 1, spoken: 40, clips: ROBOT }, {}, id)
    expect(out.get('say')).toBe('I lost my keys.')
    expect(out.get('ready')).toBe(1)
    expect(out.get('mood')).toBe('neutral') // the old sentence's 40 isn't this reply's
    out = await frame({ text: chunks[2], done: 0, spoken: 0, clips: ROBOT }, {}, id) // the voice starts this one
    expect(out.get('mood')).toBe('sad')
  })

  it('acts on a reply that is only tags at once: the voice has nothing to say, so Spoken never moves', async () => {
    const id = `only${n}`
    let out = await frame({ text: '*waves*', done: 0, spoken: 46, clips: ROBOT }, {}, id) // the voice ended the last reply at 46
    expect(out.get('gestureFired')).toBe(0)
    out = await frame({ text: '*waves*', done: 1, spoken: 46, clips: ROBOT }, {}, id)
    expect(out.get('say')).toBe('')
    expect(out.get('gestureFired')).toBe(1)
    expect(out.get('gesture')).toBe('Wave')
  })

  it('Done for the same text again is a new reply: said and acted again (Character Chat Reset brings back its greeting)', async () => {
    const id = `again${n}`
    const text = '[happy] Oh, hello! *waves*'
    let out = await frame({ text, done: 1, spoken: 0, clips: ROBOT }, {}, id)
    expect(out.get('ready')).toBe(1)
    const end = String(out.get('say')).length // the wave sits at the end
    await frame({ text, done: 0, spoken: end - 1, clips: ROBOT }, {}, id) // the voice says it
    out = await frame({ text, done: 0, spoken: end, clips: ROBOT }, {}, id)
    expect(out.get('gestureFired')).toBe(1)
    const later = Date.now() + 3000 // past act's 2.5 s gesture cooldown, as a spoken greeting is
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    out = await frame({ text, done: 1, spoken: end, clips: ROBOT }, {}, id) // Reset: the greeting again
    expect(out.get('ready')).toBe(1)
    expect(out.get('gestureFired')).toBe(0) // waits for the voice to start it over
    await frame({ text, done: 0, spoken: 0, clips: ROBOT }, {}, id)
    out = await frame({ text, done: 0, spoken: end, clips: ROBOT }, {}, id)
    expect(out.get('gestureFired')).toBe(1)
    clock.mockRestore()
  })

  it("keeps to the avatar's moods: no mouth shapes or blinks, and the five Alive shows by default", async () => {
    expect(moodsOf(BOXY)).toEqual(['happy'])
    let out = await frame({ text: 'hi', expressions: BOXY })
    expect(String(out.get('prompt'))).toMatch(/moods: happy\b/)
    expect(String(out.get('prompt'))).not.toMatch(/\baa\b|blink/)
    out = await frame({ text: '[angry] Stop that.', expressions: BOXY }, {}, `boxy${n}`)
    expect(out.get('say')).toBe('Stop that.')
    expect(out.get('mood')).toBe('neutral') // Boxy can't look angry
    out = await frame({ text: '[angry] Stop that.' }, {}, `default${n}`)
    expect(out.get('mood')).toBe('angry')
    for (const m of DEFAULT_MOODS) expect(String(out.get('prompt'))).toContain(m)
  })

  it('holds a posture on its clip, and lists the gestures and postures in Prompt', async () => {
    const out = await frame({ text: 'Let me rest. [sit]', clips: ROBOT })
    expect(out.get('posture')).toBe('Sitting')
    expect(String(out.get('prompt'))).toMatch(/gestures: .*wave/)
    expect(String(out.get('prompt'))).toMatch(/postures.*sit/)
  })

  it('in Tags and words mode, finds a mood in an untagged sentence', async () => {
    let out = await frame({ text: "I'm so happy you came!" })
    expect(out.get('mood')).toBe('neutral')
    out = await frame({ text: "I'm so happy you came!" }, { mode: 'hybrid' }, `hybrid${n}`)
    expect(out.get('mood')).toBe('happy')
  })
})
