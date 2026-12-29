import { describe, it, expect } from 'vitest'
import { parseMidi, writeMidi, type MidiFileEvent } from 'bellowsjs'
import { buildSong, parseSong, SongPlayer, SongRecorder, RECORD_TPQ } from '@latch/engine-ts/services/midi/midiFile'

const TPQ = 480
const note = (tick: number, n: number, len = 240, channel = 0): MidiFileEvent[] => [
  { tick, type: 'noteOn', channel, data: { note: n, velocity: 100 } },
  { tick: tick + len, type: 'noteOff', channel, data: { note: n, velocity: 0 } },
]

describe('a MIDI file as a song', () => {
  it('applies the tempo map, across tracks, and keeps track names', () => {
    // 120 BPM for the first beat, then 60 BPM (format 1: tempo in the first track).
    const tempo: MidiFileEvent[] = [
      { tick: 0, type: 'tempo', data: { usPerQuarter: 500_000 } },
      { tick: TPQ, type: 'tempo', data: { usPerQuarter: 1_000_000 } },
    ]
    const melody: MidiFileEvent[] = [{ tick: 0, type: 'trackName', data: { text: 'Lead' } }, ...note(0, 60), ...note(TPQ, 62), ...note(TPQ * 2, 64)]
    const song = buildSong(parseMidi(writeMidi([tempo, melody], TPQ)))
    const ons = song.events.filter((e) => e.msg.type === 'noteon')
    expect(ons.map((e) => e.ms)).toEqual([0, 500, 1500]) // beat 1 at 120, beat 2 at 60
    expect(ons.every((e) => e.track === 1)).toBe(true)
    expect(song.bpm).toBe(120)
    expect(song.trackNames).toEqual(['', 'Lead'])
    expect(song.durationMs).toBe(1500 + 500) // the last note-off, half a beat at 60
  })

  it('refuses bytes that are not a MIDI file', async () => {
    await expect(parseSong(new TextEncoder().encode('not midi').buffer as ArrayBuffer)).rejects.toThrow()
  })
})

const song = () => buildSong(parseMidi(writeMidi([[{ tick: 0, type: 'tempo', data: { usPerQuarter: 500_000 } }, ...note(0, 60), ...note(TPQ, 62), ...note(TPQ * 2, 64, 480)]], TPQ)))
// Notes at 0, 500, 1000 ms; the last ends at 1500 = the duration.

describe('playing a song', () => {
  it('gives each event once, in time, and ends', () => {
    const p = new SongPlayer(song())
    p.play(1000)
    const at = (t: number) => p.due(1000 + t).events.map((e) => `${e.msg.type}:${'note' in e.msg ? e.msg.note : ''}`)
    expect(at(0)).toEqual(['noteon:60'])
    expect(at(400)).toEqual(['noteoff:60'])
    expect(at(450)).toEqual([])
    expect(at(1000)).toEqual(['noteon:62', 'noteoff:62', 'noteon:64'])
    expect([...p.held.keys()]).toEqual(['0:64'])
    const end = p.due(1000 + 1600)
    expect(end.ended).toBe(true)
    expect(p.playing).toBe(false)
    expect(p.held.size).toBe(0)
  })

  it('loops without losing the last note-off or doubling the first note-on', () => {
    const p = new SongPlayer(song())
    p.setLoop(true, 0)
    p.play(0)
    const head = [...p.due(0).events, ...p.due(1400).events].map((e) => e.msg.type)
    const seam = p.due(1600).events.map((e) => `${e.msg.type}:${'note' in e.msg ? e.msg.note : ''}`)
    expect(seam).toEqual(['noteoff:64', 'noteon:60']) // the end's note-off, then the next loop's first note
    const all = [...head, ...seam.map((x) => x.split(':')[0]), ...p.due(3100).events.map((e) => e.msg.type)]
    // Loops 1 and 2 whole (3 notes each), and loop 3's first note at 3000 ms; its note-off is at 3250.
    expect(all.filter((t) => t === 'noteon')).toHaveLength(7)
    expect(all.filter((t) => t === 'noteoff')).toHaveLength(6)
    expect(p.position(3100)).toBe(100)
  })

  it('a BPM change keeps its place; sends go ahead with their times, once', () => {
    const p = new SongPlayer(song())
    p.play(0)
    const first = p.ahead(0, 600)
    expect(first.map((e) => e.at)).toEqual([0, 250, 500])
    expect(p.ahead(100, 600).map((e) => e.at)).toEqual([]) // nothing new before 700
    p.due(400)
    p.setRate(2, 400) // twice as fast from here: song 400 ms in
    expect(p.position(400)).toBe(400)
    expect(p.position(500)).toBe(600)
    const later = p.ahead(400, 600) // up to song 1600: the rest
    expect(later[0].at).toBeCloseTo(400 + (750 - 400) / 2) // the note-off at song 750
  })
})

describe('recording a song', () => {
  it('writes what was played at the BPM, releasing held notes at the end', async () => {
    const r = new SongRecorder(1000)
    r.add({ type: 'noteon', channel: 0, note: 60, velocity: 90 }, 1000)
    r.add({ type: 'cc', channel: 1, controller: 7, value: 64 }, 1250)
    r.add({ type: 'noteoff', channel: 0, note: 60, velocity: 0 }, 1500)
    r.add({ type: 'noteon', channel: 0, note: 67, velocity: 90 }, 1500)
    r.add({ type: 'clock' }, 1600) // not something a file keeps
    expect(r.events).toHaveLength(4)
    const blob = await r.write(120, 2000, 'Take')
    const parsed = parseMidi(await blob.arrayBuffer())
    expect(parsed.ticksPerQuarter).toBe(RECORD_TPQ)
    const evs = parsed.tracks[0].map((e) => [e.tick, e.type])
    expect(evs).toEqual([
      [0, 'tempo'], [0, 'trackName'], [0, 'noteOn'], [240, 'controlChange'], [480, 'noteOff'], [480, 'noteOn'], [960, 'noteOff'], [960, 'endOfTrack'],
    ])
    // And it plays back the same.
    const back = buildSong(parsed)
    expect(back.events.filter((e) => e.msg.type === 'noteon').map((e) => e.ms)).toEqual([0, 500])
  })

describe('loop turned off part-way through a later pass (review 1.8.1)', () => {
  it('plays on to the end of this pass, note-offs included, then ends', () => {
    const p = new SongPlayer(song())
    p.setLoop(true, 0)
    p.play(0)
    p.due(1500 + 1100) // second pass, the last note (at 1000) sounding
    p.ahead(1500 + 1100, 100)
    p.setLoop(false, 2600)
    expect(p.position(2600)).toBe(1100)
    const rest = p.due(3100)
    expect(rest.events.map((e) => e.msg.type)).toEqual(['noteoff'])
    expect(rest.ended).toBe(true)
  })
})
})
