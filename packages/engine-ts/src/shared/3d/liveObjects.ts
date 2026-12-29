/**
 * 3D objects whose contents change after their node first outputs them: a Gaussian splat that
 * loads later, a depth mesh rebuilt as the depth map moves. Group 3D copies what is wired into
 * it, and a copy keeps the contents of the moment it was made (a Spark SplatMesh even copies as an
 * empty one), so Group 3D holds a live object itself instead. No imports: any node can use it.
 */
const live = new WeakSet<object>()

/** Mark `obj` live: Group 3D holds it, not a copy. Returns it. */
export function markLive<T extends object>(obj: T): T {
  live.add(obj)
  return obj
}

/** Whether Group 3D should hold `obj` itself rather than a copy. */
export function isLive(obj: object): boolean {
  return live.has(obj)
}
