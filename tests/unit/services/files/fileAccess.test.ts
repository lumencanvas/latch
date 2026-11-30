import { describe, it, expect } from 'vitest'
import { parseExtensions, toBlob } from '@/services/files/fileAccess'

describe('file access helpers', () => {
  it('reads an extensions list however it is typed', () => {
    expect(parseExtensions('.csv, json  TXT;')).toEqual(['.csv', '.json', '.txt'])
    expect(parseExtensions('')).toEqual([])
  })

  it('writes text as text, bytes as bytes and anything else as JSON', async () => {
    expect(toBlob('hi', 'auto').type).toBe('text/plain')
    expect(await toBlob({ a: 1 }, 'auto').text()).toBe('{\n  "a": 1\n}')
    expect(toBlob(new Uint8Array([1, 2]), 'auto').type).toBe('application/octet-stream')
    expect(await toBlob('hi', 'json').text()).toBe('"hi"')
    expect(await toBlob(42, 'text').text()).toBe('42')
    expect(await toBlob(null, 'text').text()).toBe('')
  })
})
