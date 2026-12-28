/**
 * The three.js objects of the core's 3D nodes, and the core's numbers for the page's own. The core
 * keeps its scene as data (`latch-core/src/three`); here each of its items is a real three.js
 * object, made when it is first drawn or handed to a page node and written as it changes
 * (`latch-wasm/src/three.rs` says when). A page node's own object gets a number too, so a Rust Scene
 * 3D holds a TypeScript node's mesh as it holds a Rust one's.
 */
import * as THREE from 'three'
import { avatarOf } from '@/services/visual/avatars'
import { releaseSparkRenderers } from '@/services/visual/splats'
import { clipOf, plainClip, type PlainClip } from './clips'
import { buildGeometry, writeGeometry } from './geometry'
import { buildMaterial, buildTexture, portable, writeMaterial, writeTexture } from './look'
import { arrange, buildObject, writeObject, writeSkeleton } from './object3d'
import { geometryVersion, placeOf, propsOf, readGeometry, readMaterial, readObject, type Fields, type Read } from './read'
import type { Props } from './values'

/** Numbers from here on are the page's to give (`latch-core/src/three/mod.rs`, `PAGE_ITEMS`). */
const PAGE = 0x8000_0000

type Ours = THREE.Object3D | THREE.Material | THREE.BufferGeometry | THREE.Texture

export const isScenes = (v: object): v is THREE.Object3D | THREE.Material | THREE.BufferGeometry => {
  const t = v as { isObject3D?: true; isMaterial?: true; isBufferGeometry?: true }
  return !!(t.isObject3D || t.isMaterial || t.isBufferGeometry)
}

/** What changed of an object: its number, the props now different, its children if they are. */
export type Change = [number, Props, THREE.Object3D[] | undefined]

/** Every prop of every object lent goes through here each time code has run: the short ways come first. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const [x, y] = [a as ArrayLike<unknown>, b as ArrayLike<unknown>]
    if (x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (!same(x[i], y[i])) return false
    return true
  }
  if (isScenes(a) || isScenes(b) || a instanceof THREE.Texture) return false
  const [x, y] = [a as Props, b as Props]
  const keys = Object.keys(x)
  return keys.length === Object.keys(y).length && keys.every((k) => same(x[k], y[k]))
}

/** The props of `now` that aren't as they were; undefined where all are. */
function differing(now: Fields, before: Fields): Props | undefined {
  let out: Props | undefined
  for (let i = 0; i < now.length; i += 2) {
    // Read in the same order, but for what the code added or took away.
    const at = now[i] === before[i] ? i : placeOf(now[i], before)
    if (at < 0 ? now[i + 1] !== undefined : !same(now[i + 1], before[at + 1])) (out ??= {})[now[i] as string] = now[i + 1]
  }
  return out
}

export class ThreeObjects {
  private readonly items = new Map<number, Ours>()
  private readonly numbers = new WeakMap<object, number>()
  /** Items standing for an object that is someone else's: never let go of here. */
  private readonly borrowed = new Set<number>()
  /** Page objects the core has instead of a node of the page's, and what frees each. */
  private readonly owned = new WeakMap<object, () => void>()
  private pages = PAGE
  /** Page objects that crossed since the core last read them, and those it has read this time. */
  private readonly crossed = new Set<object>()
  private readonly landed = new Set<object>()
  private readonly versions = new WeakMap<THREE.BufferGeometry, string>()
  private readonly clips = new Map<number, THREE.AnimationClip>()
  private readonly clipNumbers = new WeakMap<THREE.AnimationClip, number>()
  private lent = new Map<object, Read>()
  /** Where each object was when `moved` last looked. */
  private readonly poses = new WeakMap<THREE.Object3D, number[]>()

  constructor(private readonly environment: (n: number) => THREE.Texture) {}

  /** The object for one of the core's numbers. */
  readonly find = (n: number): Ours | undefined => this.items.get(n)

  // ── the core's, made and written ──────────────────────────────────────────────────────────────

  make(n: number, kind: string, p: Props): void {
    if (kind === 'PMREMTexture') {
      this.borrow(n, this.environment(p.environment as number))
      return
    }
    let made: Ours
    // A copy of a page's own object, which three knows how to copy.
    if (p.page) made = (p.page as THREE.Object3D).clone(false)
    else if (kind.endsWith('Texture')) made = buildTexture(kind, p)
    else if (kind.endsWith('Geometry')) made = buildGeometry(kind, p)
    else if (kind.endsWith('Material')) made = buildMaterial(kind, p)
    else made = buildObject(kind, p)
    this.pair(n, made)
    if (!kind.endsWith('Geometry')) this.write(n, p)
  }

  write(n: number, p: Props): void {
    const item = this.items.get(n)
    if (item instanceof THREE.Texture) this.writeTexture(n, item, p)
    else if (item instanceof THREE.BufferGeometry) writeGeometry(item, p)
    else if (item instanceof THREE.Material) writeMaterial(item, p)
    else if (item) writeObject(item, Array.isArray(p.animations) ? { ...p, animations: p.animations.map((c) => this.clip(c as { n: number })) } : p)
  }

  /** Once everything is made: what's under it, and the bones it moves with. */
  arrange(n: number, children: THREE.Object3D[] | undefined, skeleton: Parameters<typeof writeSkeleton>[1] | undefined, bind: number[] | undefined): void {
    const o = this.items.get(n) as THREE.Object3D
    if (children) arrange(o, children, (c) => this.numbers.has(c))
    if (skeleton) writeSkeleton(o, skeleton, bind)
  }

  /** Gone from the core: what's ours is freed. */
  drop(ns: Uint32Array, clips: Float64Array): void {
    for (const c of clips) this.clips.delete(c)
    let splats = false
    for (const n of ns) {
      const item = this.items.get(n)
      this.items.delete(n)
      // (read whole again if it comes back)
      if (item instanceof THREE.BufferGeometry) this.versions.delete(item)
      if (!item || this.borrowed.delete(n)) continue
      splats ||= 'numSplats' in item
      if (n >= PAGE) {
        this.owned.get(item)?.()
        this.owned.delete(item)
        continue
      }
      this.numbers.delete(item)
      if (item instanceof THREE.Object3D) item.removeFromParent()
      ;(item as Partial<{ dispose(): void }>).dispose?.()
    }
    if (splats) releaseSparkRenderers()
  }

  /** `item` was made for the core: `free` runs when the core lets go of it. */
  own(item: THREE.Object3D, free: () => void): void {
    this.owned.set(item, free)
  }

  private pair(n: number, item: Ours): void {
    this.items.set(n, item)
    this.numbers.set(item, n)
  }

  private borrow(n: number, item: Ours): void {
    this.items.set(n, item)
    this.borrowed.add(n)
  }

  private writeTexture(n: number, texture: THREE.Texture, p: Props): void {
    const theirs = portable(p)
    if (theirs) {
      if (theirs === texture) return
      if (!this.borrowed.has(n)) texture.dispose()
      this.borrow(n, theirs)
      this.swap(texture, theirs)
    } else if (this.borrowed.has(n) && 'image' in p) {
      const own = buildTexture('CanvasTexture', p)
      this.borrowed.delete(n)
      this.pair(n, own)
      writeTexture(own, p)
      this.swap(texture, own)
    } else if (!this.borrowed.has(n)) writeTexture(texture, p)
  }

  /** The materials showing `old` show `now`. */
  private swap(old: THREE.Texture, now: THREE.Texture): void {
    for (const m of this.items.values()) {
      if (!(m instanceof THREE.Material)) continue
      for (const [key, v] of Object.entries(m)) {
        if (v !== old) continue
        ;(m as unknown as Props)[key] = now
        m.needsUpdate = true
      }
      for (const u of Object.values((m as Partial<THREE.ShaderMaterial>).uniforms ?? {})) if (u.value === old) u.value = now
    }
  }

  private clip({ n, clip }: { n: number; clip?: PlainClip }): THREE.AnimationClip | undefined {
    if (clip) {
      const made = clipOf(clip)
      this.clips.set(n, made)
      this.clipNumbers.set(made, n)
    }
    return this.clips.get(n)
  }

  // ── the page's own, read ──────────────────────────────────────────────────────────────────────

  /** `three#<n>` for a scene's object, material or geometry; undefined for anything else. */
  handleOf(v: unknown): string | undefined {
    if (typeof v !== 'object' || v === null || !isScenes(v)) return undefined
    let n = this.numbers.get(v)
    if (n === undefined) this.numbers.set(v, (n = this.pages++))
    if (n >= PAGE) {
      this.items.set(n, v)
      if (!this.landed.has(v)) this.crossed.add(v)
    }
    return `three#${n}`
  }

  /**
   * What crossed since this last gave nothing, each as it is now: `[n, kind, props, children]`. What an
   * object holds crosses as these do, so ask until there is none.
   */
  read(): [number, string, Props, THREE.Object3D[]][] {
    const out: [number, string, Props, THREE.Object3D[]][] = []
    for (const v of this.crossed) {
      this.landed.add(v)
      const n = this.numbers.get(v)!
      if (v instanceof THREE.BufferGeometry) {
        const version = geometryVersion(v)
        if (this.versions.get(v) === version) continue
        this.versions.set(v, version)
        const { kind, props } = readGeometry(v)
        out.push([n, kind, props, []])
      } else {
        const { kind, fields, children } = this.readItem(v as THREE.Object3D | THREE.Material)
        out.push([n, kind, propsOf(fields), children])
      }
    }
    this.crossed.clear()
    if (!out.length) this.landed.clear()
    return out
  }

  private readItem(v: THREE.Object3D | THREE.Material): Read {
    if (v instanceof THREE.Material) return readMaterial(v)
    const read = readObject(v)
    if (v.animations.length) read.fields.push('animations', v.animations.map((c) => this.numbered(c)))
    const avatar = avatarOf(v)
    if (avatar) read.fields.push('avatar', { bones: avatar.avatar.bones, source: avatar.source })
    return read
  }

  /** A clip by number, whole the first time. */
  private numbered(c: THREE.AnimationClip): { n: number; clip?: PlainClip } {
    const known = this.clipNumbers.get(c)
    if (known !== undefined) return { n: known }
    const n = this.pages++
    this.clipNumbers.set(c, n)
    this.clips.set(n, c)
    return { n, clip: plainClip(c) }
  }

  // ── lent to the page's code ───────────────────────────────────────────────────────────────────

  /** These, and what's in them, go to code that may change them: a page node, a script. */
  lend(ns: Uint32Array): void {
    this.lent = new Map()
    for (const n of ns) this.look(this.items.get(n), (v) => {
      if (this.lent.has(v)) return false
      const { kind, fields, children } = this.readItem(v)
      // (Its values are this reading's own but for `userData`, which the code may write to.)
      const at = placeOf('userData', fields)
      if (at >= 0) fields[at + 1] = { ...(fields[at + 1] as Props) }
      this.lent.set(v, { kind, fields, children: [...children] })
      return true
    })
  }

  /** What that code changed of them. */
  changes(): Change[] {
    const out: Change[] = []
    for (const [v, before] of this.lent) {
      const n = this.numbers.get(v)
      if (n === undefined) continue
      const { fields, children } = this.readItem(v as THREE.Object3D | THREE.Material)
      const changed = differing(fields, before.fields)
      const moved = !same(children, before.children)
      if (changed || moved) out.push([n, changed ?? {}, moved ? children : undefined])
    }
    this.lent.clear()
    return out
  }

  /** What moved under `n` since this last said: places, turns, sizes, what shows, morphs. */
  moved(n: number): Change[] {
    const out: Change[] = []
    const root = this.items.get(n)
    if (root instanceof THREE.Object3D) root.traverse((o) => {
      const number = this.numbers.get(o)
      if (number === undefined) return
      const { position: p, quaternion: q, rotation: r, scale: s } = o
      const morphs = (o as THREE.Mesh).morphTargetInfluences
      const now = [p.x, p.y, p.z, q.x, q.y, q.z, q.w, r.x, r.y, r.z, s.x, s.y, s.z, +o.visible, ...(morphs ?? [])]
      const before = this.poses.get(o)
      if (before?.length === now.length && now.every((x, i) => Object.is(x, before[i]))) return
      this.poses.set(o, now)
      const props: Props = { position: now.slice(0, 3), quaternion: now.slice(3, 7), rotation: now.slice(7, 10), scale: now.slice(10, 13), visible: o.visible }
      if (morphs) props.morphTargetInfluences = [...morphs]
      out.push([number, props, undefined])
    })
    return out
  }

  private look(v: Ours | undefined, visit: (v: THREE.Object3D | THREE.Material) => boolean): void {
    if (v instanceof THREE.Material) visit(v)
    else if (v instanceof THREE.Object3D && visit(v)) {
      const { material } = v as THREE.Mesh
      if (material) for (const m of Array.isArray(material) ? material : [material]) visit(m)
      for (const c of v.children) this.look(c, visit)
    }
  }
}
