/**
 * FBX files for the vector stories, written from one tree in either of the format's two forms: the
 * ASCII one (7.4) and the binary one, its longer arrays compressed. A node is `n(name, props,
 * children)`.
 */
import { zlibSync } from 'three/examples/jsm/libs/fflate.module.js'

/** An object's id, a 64-bit whole number. */
export class Id {
  constructor(readonly n: number) {}
}
/** An object's name with its class: `Geometry::Quad`. */
export class Named {
  constructor(
    readonly of: string,
    readonly name: string,
  ) {}
}
/** A list: doubles, whole numbers, or 64-bit whole numbers (key times). */
export class List {
  constructor(
    readonly type: 'd' | 'i' | 'l',
    readonly values: number[],
  ) {}
}

type Prop = number | string | Id | Named | List | Uint8Array
export interface FbxNode {
  name: string
  props: Prop[]
  children: FbxNode[]
}

export const n = (name: string, props: Prop[] = [], children: FbxNode[] = []): FbxNode => ({ name, props, children })
export const doubles = (name: string, values: number[]) => n(name, [new List('d', values)])
export const ints = (name: string, values: number[]) => n(name, [new List('i', values)])
/** `Properties70`: each `[name, type, ...values]`. */
export const properties = (...ps: Array<[string, string, ...Array<number | string>]>) =>
  n('Properties70', [], ps.map(([name, type, ...values]) => n('P', [name, type, '', 'A', ...values])))
/** A connection: the child, the parent, and what of the parent's it is. */
export const link = (child: number, parent: number, of?: string) =>
  n('C', [of === undefined ? 'OO' : 'OP', new Id(child), new Id(parent), ...(of === undefined ? [] : [of])])

export function asciiFbx(tree: FbxNode[]): string {
  const lines = ['; FBX 7.4.0 project file', '; ----------------------------------------------------', '']
  const text = (p: Prop) =>
    p instanceof Id ? String(p.n) : p instanceof Named ? `"${p.of}::${p.name}"` : typeof p === 'string' ? `"${p}"` : String(p)
  const write = (node: FbxNode, depth: number) => {
    const tab = '\t'.repeat(depth)
    const [first] = node.props
    if (first instanceof List) {
      // A long one goes on over the next lines, as exporters break them.
      const rows: string[] = []
      for (let i = 0; i < first.values.length; i += 12) rows.push(first.values.slice(i, i + 12).join(','))
      lines.push(`${tab}${node.name}: *${first.values.length} {`, `${tab}\ta: ${rows.join(',\n')}`, `${tab}} `)
    } else if (first instanceof Uint8Array) {
      lines.push(`${tab}${node.name}: ,`, `${tab}\t"${btoa(String.fromCharCode(...first))}"`)
    } else if (node.children.length || !node.props.length) {
      lines.push(`${tab}${node.name}: ${node.props.map(text).join(', ')} {`)
      for (const c of node.children) write(c, depth + 1)
      lines.push(`${tab}}`)
    } else {
      const [head, ...values] = [node.props.slice(0, node.name === 'P' ? 4 : 1), ...node.props.slice(node.name === 'P' ? 4 : 1)]
      lines.push(`${tab}${node.name}: ${[head.map(text).join(', '), ...(values as Prop[]).map(text)].join(',')}`)
    }
  }
  for (const node of tree) write(node, 0)
  return lines.join('\n') + '\n'
}

export function binaryFbx(tree: FbxNode[], version = 7400): Uint8Array {
  const bytes: number[] = [...new TextEncoder().encode('Kaydara FBX Binary  '), 0, 0x1a, 0]
  const pack = (size: number, set: (v: DataView) => void): number[] => {
    const b = new Uint8Array(size)
    set(new DataView(b.buffer))
    return [...b]
  }
  const u32 = (x: number) => pack(4, (v) => v.setUint32(0, x, true))
  const i64 = (x: number) => pack(8, (v) => v.setBigInt64(0, BigInt(x), true))
  const f64 = (x: number) => pack(8, (v) => v.setFloat64(0, x, true))
  const str = (s: string) => [...new TextEncoder().encode(s)]
  const code = (c: string) => c.charCodeAt(0)
  const prop = (p: Prop): number[] => {
    if (p instanceof Id) return [code('L'), ...i64(p.n)]
    if (p instanceof List) {
      const raw = p.values.flatMap((x) => (p.type === 'd' ? f64(x) : p.type === 'l' ? i64(x) : pack(4, (v) => v.setInt32(0, x, true))))
      const packed = p.values.length > 8 ? [...zlibSync(Uint8Array.from(raw))] : raw
      return [code(p.type), ...u32(p.values.length), ...u32(packed === raw ? 0 : 1), ...u32(packed.length), ...packed]
    }
    if (p instanceof Uint8Array) return [code('R'), ...u32(p.length), ...p]
    if (p instanceof Named || typeof p === 'string') {
      const s = str(typeof p === 'string' ? p : `${p.name}\0\x01${p.of}`)
      return [code('S'), ...u32(s.length), ...s]
    }
    return Number.isInteger(p) ? [code('I'), ...pack(4, (v) => v.setInt32(0, p, true))] : [code('D'), ...f64(p)]
  }
  const NONE = new Array<number>(13).fill(0)
  const write = (node: FbxNode) => {
    const at = bytes.length
    const props = node.props.flatMap(prop)
    const name = str(node.name)
    bytes.push(...NONE.slice(1), name.length, ...name, ...props)
    if (node.children.length || !node.props.length) {
      for (const c of node.children) write(c)
      bytes.push(...NONE)
    }
    const head = [...u32(bytes.length), ...u32(node.props.length), ...u32(props.length)]
    head.forEach((b, i) => (bytes[at + i] = b))
  }
  bytes.push(...u32(version))
  for (const node of tree) write(node)
  // The footer: what the loader stops at.
  bytes.push(...NONE, ...new Array<number>(160).fill(0))
  return Uint8Array.from(bytes)
}
