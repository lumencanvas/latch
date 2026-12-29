import { describe, it, expect } from 'vitest'
import { cycleEvents, noteNumber, parsePattern, PatternError, stepEvents, stepsPerCycle } from '@latch/engine-ts/utils/patternParser'

/** "start:note" for each event of a cycle, starts as fractions of the cycle. */
const show = (text: string, cycle = 0) => cycleEvents(parsePattern(text), cycle).map((e) => `${+e.start.toFixed(4)}:${e.note}${e.maybe ? '?' : ''}`)
const notesOf = (text: string, cycles: number) => Array.from({ length: cycles }, (_, c) => cycleEvents(parsePattern(text), c).map((e) => e.note).join(' '))
const errorOf = (text: string) => {
  try {
    parsePattern(text)
  } catch (e) {
    return e instanceof PatternError ? [e.column, e.message] : String(e)
  }
  return null
}

describe('note words', () => {
  it('reads names, accidentals, octaves and MIDI numbers', () => {
    expect(['c4', 'C4', 'a4', 'eb3', 'f#5', 'cs2', 'bb3', 'b3', 'c', 'e', '60', '0', 'c-1'].map(noteNumber)).toEqual([60, 60, 69, 51, 78, 37, 58, 59, 60, 64, 60, 0, 0])
    expect(['h4', '128', 'c99', 'x'].map(noteNumber)).toEqual([null, null, null, null])
  })
})

describe('pattern timing', () => {
  it('shares a cycle between a sequence and fits groups into one item', () => {
    expect(show('c4 e4 g4')).toEqual(['0:60', '0.3333:64', '0.6667:67'])
    expect(show('[c4 e4] g4')).toEqual(['0:60', '0.25:64', '0.5:67'])
    expect(show('c4 ~ e4 ~')).toEqual(['0:60', '0.5:64'])
  })

  it('layers with commas (chords) and marks maybes', () => {
    expect(show('[c4,e4,g4] a4')).toEqual(['0:60', '0:64', '0:67', '0.5:69'])
    expect(show('c4? e4')).toEqual(['0:60?', '0.5:64'])
  })

  it('repeats with *, stretches with /, and alternates with < >', () => {
    expect(show('c4*2 e4')).toEqual(['0:60', '0.25:60', '0.5:64'])
    expect(notesOf('c4/2 e4', 4)).toEqual(['60 64', '64', '60 64', '64'])
    expect(notesOf('[c4 e4 g4 b4]/2', 2)).toEqual(['60 64', '67 71'])
    expect(notesOf('<c4 e4 g4>', 4)).toEqual(['60', '64', '67', '60'])
    expect(notesOf('<c4 <e4 g4>>', 4)).toEqual(['60', '64', '60', '67'])
    expect(notesOf('<c4 e4>*2', 2)).toEqual(['60 64', '60 64'])
  })
})

describe('steps', () => {
  it('finds the grid each pattern needs', () => {
    expect([stepsPerCycle(parsePattern('c4 e4 g4')), stepsPerCycle(parsePattern('[c4 e4] g4')), stepsPerCycle(parsePattern('c4*3 e4'))]).toEqual([3, 4, 6])
  })

  it('hands each step the events that start in it, across cycles', () => {
    const p = parsePattern('<c4 e4> ~ [g4 a4]')
    const steps = stepsPerCycle(p)
    expect(steps).toBe(6)
    const played = Array.from({ length: 12 }, (_, s) => stepEvents(p, s, steps).map((e) => e.note).join(','))
    expect(played).toEqual(['60', '', '', '', '67', '69', '64', '', '', '', '67', '69'])
    // A coarser grid than the pattern gathers several onsets into one step.
    expect(stepEvents(parsePattern('[c4 e4] g4'), 0, 2).map((e) => e.note)).toEqual([60, 64])
  })
})

describe('errors', () => {
  it('says what is wrong and where', () => {
    expect(errorOf('c4 [e4 g4')).toEqual([10, 'column 10: expected ]'])
    expect(errorOf('c4 h4')).toEqual([4, 'column 4: "h4" isn\'t a note (try c4, eb3, f#5 or 60)'])
    expect(errorOf('c4*0')).toEqual([4, 'column 4: *0: use a number from 1 to 64'])
    expect(errorOf('c4 ]')).toEqual([4, 'column 4: unexpected ]'])
    expect(errorOf('')).toEqual([1, 'column 1: expected a note, ~, [ or <'])
    expect(errorOf('c4*')).toEqual([4, 'column 4: expected a number after *'])
    expect(errorOf('[]')).toEqual([2, 'column 2: expected a note, ~, [ or <'])
    // A pattern that would explode (16.7 million notes a cycle) is refused before it's built.
    expect(errorOf('c4*64*64*64*64')).toEqual([1, 'column 1: too many notes in one cycle (the most is 4096)'])
    expect(errorOf('c4*64*64')).toBeNull()
    expect(errorOf('<c4*64*64 e4>*2')).toEqual([1, 'column 1: too many notes in one cycle (the most is 4096)'])
  })
})
