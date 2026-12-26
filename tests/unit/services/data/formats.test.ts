import { describe, it, expect, beforeAll } from 'vitest'
import { formatLib, loadFormat, memo, parseCsv, parseXml, parseYaml, selectHtml, writeCsv, writeXml, writeYaml } from '@/services/data/formats'

beforeAll(async () => {
  await Promise.all([loadFormat('csv'), loadFormat('xml'), loadFormat('yaml')])
})

describe('csv', () => {
  it('reads rows by header with typed values, guesses tabs, and writes back', () => {
    const lib = formatLib('csv')!
    const r = parseCsv(lib, 'name,score,on\nada,3,true\nbo,4.5,false\n', { header: true, typed: true, delimiter: '' })
    expect(r.value).toEqual({ rows: [{ name: 'ada', score: 3, on: true }, { name: 'bo', score: 4.5, on: false }], columns: ['name', 'score', 'on'] })
    expect(parseCsv(lib, 'a\tb\n1\t2', { header: false, typed: false, delimiter: '' }).value.rows).toEqual([['a', 'b'], ['1', '2']])
    expect(writeCsv(lib, r.value.rows, { header: true, delimiter: '' }).value).toBe('name,score,on\r\nada,3,true\r\nbo,4.5,false')
  })

  it('reports a malformed row', () => {
    const r = parseCsv(formatLib('csv')!, 'a,b\n"unclosed,2', { header: true, typed: true, delimiter: '' })
    expect(r.error).toMatch(/^row \d+: Quoted field unterminated/)
  })
})

describe('xml', () => {
  it('reads elements, attributes and repeats, and writes them back', () => {
    const lib = formatLib('xml')!
    const r = parseXml(lib, '<rss><item id="1">a</item><item id="2">b</item></rss>')
    expect(r.value).toEqual({ rss: { item: [{ '@id': 1, '#text': 'a' }, { '@id': 2, '#text': 'b' }] } })
    expect(writeXml(lib, { a: { '@x': 1, '#text': 'hi' } }, false).value).toBe('<a x="1">hi</a>')
  })

  it('reports broken XML with its line', () => {
    expect(parseXml(formatLib('xml')!, '<a>\n<b></a>').error).toMatch(/^line 2: /)
  })
})

describe('yaml', () => {
  it('reads and writes, with errors by line', () => {
    const lib = formatLib('yaml')!
    expect(parseYaml(lib, 'speed: 2\ncolors: [red, blue]').value).toEqual({ speed: 2, colors: ['red', 'blue'] })
    expect(writeYaml(lib, { a: [1, 2] }).value).toBe('a:\n  - 1\n  - 2\n')
    expect(parseYaml(lib, 'a: [1, 2\nb: 3').error).toMatch(/^line \d+: /)
  })

  it('refuses an alias bomb', () => {
    const bomb = ['a: &a [x,x,x,x,x,x,x,x,x,x]', ...Array.from({ length: 8 }, (_, i) => `${String.fromCharCode(98 + i)}: &${String.fromCharCode(98 + i)} [${Array(10).fill(`*${String.fromCharCode(97 + i)}`).join(',')}]`)].join('\n')
    expect(parseYaml(formatLib('yaml')!, bomb).error).toBeTruthy()
  })
})

describe('hostile input (pinned: these come from untrusted files and pages)', () => {
  it('XML refuses __proto__ names and never expands nested entities (billion laughs)', () => {
    const lib = formatLib('xml')!
    expect(parseXml(lib, '<r><__proto__><polluted>1</polluted></__proto__></r>').error).toMatch(/__proto__/)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    const lol = '<!DOCTYPE l [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]><r>&c;</r>'
    expect(String((parseXml(lib, lol).value as { r: unknown }).r).length).toBeLessThan(100)
  })

  it('YAML keeps __proto__ as a plain key and CSV drops it', () => {
    const y = parseYaml(formatLib('yaml')!, '__proto__:\n  polluted: 1').value as object
    expect(Object.getPrototypeOf(y)).toBe(Object.prototype)
    const c = parseCsv(formatLib('csv')!, '__proto__,b\n1,2', { header: true, typed: true, delimiter: '' }).value.rows[0] as object
    expect([Object.getPrototypeOf(c), Object.keys(c)]).toEqual([Object.prototype, ['b']])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('html select', () => {
  // That the page never runs (DOMParser documents have scripting off) is checked in a real browser:
  // happy-dom, unlike browsers, executes <script> in parsed documents.
  it('picks text or attributes, and reports a bad selector', () => {
    const html = '<h2><a href="/a">One</a></h2><h2><a href="/b"> Two </a></h2>'
    expect(selectHtml(html, 'h2 a', '').value).toEqual(['One', 'Two'])
    expect(selectHtml(html, 'h2 a', 'href').value).toEqual(['/a', '/b'])
    expect(selectHtml(html, '[', '').error).toBe("'[' isn't a valid CSS selector")
  })
})

describe('memo', () => {
  it('reruns only when a key changes', () => {
    let runs = 0
    const slot = {}
    const data = [1]
    memo(slot, ['x', data], () => ++runs)
    memo(slot, ['x', data], () => ++runs)
    memo(slot, ['y', data], () => ++runs)
    expect(runs).toBe(2)
  })
})
