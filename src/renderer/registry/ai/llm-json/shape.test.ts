import { describe, it, expect } from 'vitest'
import { looksLikeSchema, problems, schemaFromExample, toSchema } from './shape'

describe('LLM → JSON shapes', () => {
  it('tells a schema from an example object', () => {
    expect(looksLikeSchema({ type: 'object', properties: {} })).toBe(true)
    expect(looksLikeSchema({ anyOf: [{ type: 'string' }] })).toBe(true)
    expect(looksLikeSchema({ mood: 'calm', type: 'storm' })).toBe(false) // a field named "type" with a value
    expect(looksLikeSchema({ mood: 'calm', items: 3 })).toBe(false)
  })

  it('makes a schema from an example, nested, every field required', () => {
    expect(schemaFromExample({ name: 'a', tags: ['x'], pos: { x: 1 }, on: true })).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        pos: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] },
        on: { type: 'boolean' },
      },
      required: ['name', 'tags', 'pos', 'on'],
    })
  })

  it('reads text or objects, strips what grammars refuse, and refuses non-objects', () => {
    expect(toSchema('{"a": 1}')).toEqual({ type: 'object', properties: { a: { type: 'number' } }, required: ['a'] })
    expect(toSchema({ type: 'object', title: 'T', properties: { s: { type: 'string', maxLength: 4 } } })).toEqual({ type: 'object', properties: { s: { type: 'string' } } })
    expect(() => toSchema('[1, 2]')).toThrow(/JSON object/)
    expect(() => toSchema('  ')).toThrow(/schema or an example/)
    expect(() => toSchema('{nope')).toThrow(/valid JSON/)
  })

  it('finds missing fields, wrong types and enums, through objects, arrays and choices', () => {
    const schema = toSchema({
      type: 'object',
      properties: {
        n: { type: 'integer' },
        mode: { enum: ['a', 'b'] },
        pts: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] } },
        v: { anyOf: [{ type: 'string' }, { type: 'number' }] },
      },
      required: ['n', 'mode'],
    })
    expect(problems(schema, { n: 2, mode: 'a', pts: [{ x: 1 }], v: 3 })).toEqual([])
    expect(problems(schema, { n: 2.5, mode: 'c', pts: [{ x: 1 }, {}], v: true })).toEqual([
      'n should be integer, not number',
      'mode should be one of "a", "b"',
      'pts[1].x is missing',
      'v matches none of the choices',
    ])
    expect(problems(schema, { mode: 'a' })).toEqual(['n is missing'])
    expect(problems(schema, [1])).toEqual(['the reply should be object, not array'])
  })
})
