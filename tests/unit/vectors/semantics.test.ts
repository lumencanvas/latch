/**
 * The JavaScript value semantics the native port must reproduce (N0, RUST_REWORK_PLAN_2026-12.md
 * §1.1 and §4): `Number(v)`, `parseFloat`, `String(v)`, `JSON.stringify`, `+`, the executor
 * context's `num`/`bool`/`str`, `isHigh` and the string nodes' `toStr`, each over a corpus of
 * awkward values. Written to `<LATCH_VECTORS>/_semantics/values.json`; `latch-value` replays it.
 * Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import { isHigh } from '@/engine/trigger'
import { toStr } from '@/registry/string/strHelpers'
import { encodeValue, VECTOR_FORMAT } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS

const NUMBERS = [0, -0, 1, -1, 0.1, 0.2 + 0.1, 1 / 3, 2 / 3, 1e21, 1e-7, 1e-6, 123e-20, 2 ** 53, 2 ** 53 + 2, -1e-7, 5e-324, 1.7976931348623157e308, 100, 1.5e300, 123456789, 1e20, 1e100, 4.35, 0.5, 25, 1.23e-5, 3.25, -2.5e-8, NaN, Infinity, -Infinity]
const STRINGS = ['', ' ', '0', '-0', '+0', '00', '007', '1', '+5', '-5', '.5', '5.', '.', '+.', '-.5e1', '1e3', '1E3', '1e+3', '1e-3', '1e', '1e+', 'e1', '0x10', '0X1f', '-0x10', '+0x10', '0x', '0b11', '0B2', '0o7', '0o8', '1_000', 'Infinity', '-Infinity', '+Infinity', 'infinity', 'INFINITY', 'NaN', 'nan', '3abc', 'abc3', ' 4 ', '\t\n4\r\n', '  7 ﻿', ' 7 ', '　7', '\u00857', '᠎7', '1e400', '-1e-400', '0.1', '123456789012345678901234567890', '1.7976931348623157e308', '1.7976931348623159e308', '5e-324', '2e-324', '0.0000001', '1.5.5', '--1', '1-', 'true', 'null', '[1]', '{}', 'ünï', '😀', '$&', '"q"', '\\', '\u0001', '\u001f', '\u007f', ' ', 'a\nb', '12px', '  -12.5e-1xyz', '-.e1', 'Infinityx', '-Infinityx', '0x1g']
const OTHERS: unknown[] = [true, false, null, undefined, [], [5], [' 6 '], [1, 2], [null], [undefined, 1], [[1, 2], [3]], ['a', 'b'], [NaN, Infinity, -0], ['\n'], {}, { a: 1 }, { a: undefined }, { a: [1, { b: NaN }] }, { $k: 1 }, { '2': 1, '1': 2, b: 3 }, { s: 'é"\\\u0007' }]

const tag = (v: unknown) => encodeValue(v)

function row(v: unknown): Record<string, unknown> {
  const ctx = createExecutionContext({
    nodeId: 'semantics',
    inputs: new Map([['v', v]]),
    controls: new Map(),
    definition: {} as never,
    deltaTime: 0,
    totalTime: 0,
    frameCount: 0,
  })
  const json = JSON.stringify(v)
  return {
    v: tag(v),
    num: tag(Number(v)),
    ...(typeof v === 'string' ? { parseFloat: tag(parseFloat(v)) } : {}),
    str: String(v),
    json: json === undefined ? tag(undefined) : json,
    // `as never`: the point is JavaScript's `+` on whatever arrives.
    add1: tag((v as never) + 1),
    oneAdd: tag(1 + (v as never)),
    addS: tag((v as never) + 'x'),
    toStr: toStr(v),
    ctxNum: tag(ctx.num('v', 7)),
    ctxBool: ctx.bool('v', true),
    ctxStr: ctx.str('v', 'fb'),
    high: isHigh(v),
  }
}

/**
 * `Math.*` over ~2,000 inputs per function, to choose the native implementations: V8's results
 * differ from the platform libm (and between V8 versions), and a last-bit difference in `sin`
 * spreads through every node downstream of an LFO.
 */
function mathInputs(): number[] {
  const out = [0, -0, 0.5, 1, -1, 2, Math.PI, Math.PI / 2, Math.PI / 4, -Math.PI, 2 * Math.PI, 1e-300, 1e300, 5e-324, 1e22, 2 ** 52, NaN, Infinity, -Infinity]
  let u = 0.5
  for (const scale of [1e-8, 1e-3, 0.1, 1, 3, 10, 100, 1e4, 1e6, 1e10, 1e15, 1e20]) {
    for (let i = 0; i < 160; i++) {
      u = (u + 0.6180339887498949) % 1
      out.push((u - 0.5) * 2 * scale)
    }
  }
  return out
}

const UNARY = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'cbrt', 'sqrt'] as const

describe.skipIf(!dir)('Math functions', () => {
  it('writes the table', () => {
    const xs = mathInputs()
    const fns: Record<string, unknown> = {}
    for (const f of UNARY) fns[f] = xs.map((x) => tag(Math[f](x)))
    const ys = xs.map((_, i) => xs[(i * 7 + 3) % xs.length])
    fns.pow = xs.map((x, i) => tag(Math.pow(x, ys[i])))
    fns.atan2 = xs.map((x, i) => tag(Math.atan2(x, ys[i])))
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'math.json'), JSON.stringify({ format: VECTOR_FORMAT, node: process.versions.node, v8: process.versions.v8, x: xs.map(tag), y: ys.map(tag), fns }))
  })
})

describe.skipIf(!dir)('value semantics', () => {
  it('writes the table', () => {
    const rows = [...NUMBERS, ...STRINGS, ...OTHERS].map(row)
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'values.json'), JSON.stringify({ format: VECTOR_FORMAT, rows }))
  })
})
