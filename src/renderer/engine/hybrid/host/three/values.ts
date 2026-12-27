/** What an object of the core's 3D nodes holds, by three.js's names (`latch-core/src/three/mod.rs`). */
export type Props = Record<string, unknown>

export type Numbers = number[] | Float32Array

/** `target` takes a vector's parts as given (three keeps what it's given: a string stays one). */
export function setParts(target: unknown, v: unknown): void {
  if (Array.isArray(v)) (target as { set(...parts: number[]): void }).set(...(v as number[]))
}

/** A colour's parts, which are linear already. */
export function setColor(target: unknown, v: unknown): void {
  const parts = Array.isArray(v) ? v : (v as { rgb?: unknown } | null)?.rgb
  if (Array.isArray(parts)) Object.assign(target as object, { r: parts[0], g: parts[1], b: parts[2] })
}

export const isColorValue = (v: unknown): v is { rgb: number[] } =>
  typeof v === 'object' && v !== null && (v as { kind?: unknown }).kind === 'Color'
