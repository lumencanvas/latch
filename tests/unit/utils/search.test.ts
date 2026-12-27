import { describe, it, expect } from 'vitest'
import { search, searchNodes } from '@/utils/search'
import { allNodes } from '@/registry'
import { flowSnippets } from '@/data/flow-snippets'

const names = ['Constant', 'Map Range', 'Audio Input', 'Monitor', 'Slider', 'WebSocket', 'Text to Speech', 'Oscilloscope']
const find = (q: string, list = names) => search(list, q, (s) => [s])

describe('search', () => {
  it('gives everything, in its order, for an empty query', () => {
    expect(find('')).toEqual(names)
    expect(find('  ')).toEqual(names)
  })

  it('finds a word at the start, at a later word and inside', () => {
    expect(find('const')).toEqual(['Constant'])
    expect(find('range')).toEqual(['Map Range'])
    expect(find('scope')).toEqual(['Oscilloscope'])
    expect(find('RANGE')).toEqual(['Map Range'])
  })

  it('finds a name by its letters: initials, or with one missing', () => {
    expect(find('mrg')).toEqual(['Map Range'])
    expect(find('mr')).toEqual(['Map Range'])
    expect(find('tts')).toEqual(['Text to Speech'])
    expect(find('monitr')).toEqual(['Monitor'])
    // the first r isn't the one: no g comes after it in Morph
    expect(find('mrg', ['Morph Range'])).toEqual(['Morph Range'])
  })

  it("doesn't take letters scattered through a name or a sentence", () => {
    expect(find('nie')).toEqual([])
    expect(find('noise', ['Nothing on its side ever'])).toEqual([])
    expect(find('noise', ['Neither one is a sentence, or even much of a name'])).toEqual([])
    expect(search([{ about: 'A wheel that revolves around a point, evenly and forever' }], 'vol', (t) => [t.about])).toEqual([])
    expect(find('x')).toEqual([])
  })

  it('takes the words of a query in any order, each in any of the texts', () => {
    expect(find('range map')).toEqual(['Map Range'])
    expect(find('web socket')).toEqual(['WebSocket'])
    expect(find('map input')).toEqual([])
    const items = [{ n: 'Blur', d: 'Softens a texture.' }, { n: 'Blend', d: 'Mixes two.' }]
    expect(search(items, 'texture blur', (i) => [i.n, i.d])).toEqual([items[0]])
  })

  it('puts the better match first: whole, then the start, then a later word, then inside', () => {
    expect(find('scope', ['Oscilloscope', 'Big Scope', 'Scopes', 'Scope'])).toEqual(['Scope', 'Scopes', 'Big Scope', 'Oscilloscope'])
    expect(find('map range', ['Range Map', 'Map Range'])).toEqual(['Map Range', 'Range Map'])
  })

  it('counts a match in one text for more than in another', () => {
    const things = [{ name: 'Gain', note: 'reverb' }, { name: 'Reverb', note: '' }]
    expect(search(things, 'reverb', (t) => [t.note, t.name], (i) => (i === 1 ? 1.5 : 1)).map((t) => t.name)).toEqual(['Reverb', 'Gain'])
  })
})

describe('the node library', () => {
  const top = (q: string) => searchNodes(allNodes, q).map((n) => n.name)

  it.each([
    ['noise', 'Noise'], ['midi', 'MIDI'], ['lfo', 'LFO'], ['muse', 'Muse EEG'], ['http', 'HTTP Request'], ['mrg', 'Map Range'],
    ['texture noise', 'Noise Texture'], ['web socket', 'WebSocket'], ['tts', 'Text to Speech'], ['keybord', 'Keyboard'],
    ['bluetooth', 'Bluetooth LE'], ['printer', 'Thermal Printer'], ['osc', 'OSC'], ['webcam', 'Webcam'], ['blur', 'Blur'],
  ])('"%s" finds %s first', (query, name) => {
    expect(top(query)[0].startsWith(name)).toBe(true)
  })

  it("finds what has to do with it, not half the library", () => {
    for (const q of ['noise', 'lfo', 'http', 'printer', 'reverb', 'bluetooth', 'tts']) expect(top(q).length, q).toBeLessThan(25)
    expect(search(flowSnippets, 'noise', (s) => [s.name, s.description]).length).toBeLessThan(25)
    expect(top('no such thing')).toEqual([])
  })

  it('finds a node by its own name', () => {
    for (const n of allNodes.filter((_, i) => i % 5 === 0)) expect(top(n.name).slice(0, 3), n.name).toContain(n.name)
  })
})
