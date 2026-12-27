/**
 * Pose's People output: which detected body is which person. MediaPipe lists bodies in no steady
 * order, so each one is matched to the nearest body of the frame before and keeps its id (0, 1, 2…)
 * while in view. Someone lost for a moment (turned away, passed behind) gets the same id back.
 */
import type { Point3D } from '@/services/ai/MediaPipeService'

export interface Person {
  /** 0 to Max people − 1: the lowest free number when they came into view, theirs until they leave. */
  id: number
  landmarks: Point3D[]
  worldLandmarks: Point3D[]
  /** The middle of the torso in the image: 0–1, from the top left. */
  x: number
  y: number
  /** Shoulders to hips in the image, 0–1: bigger is closer. */
  size: number
}

interface Track {
  id: number
  x: number
  y: number
  size: number
  seenAt: number
}

/** How long an id waits for its person to come back, in seconds. */
export const HOLD_SECONDS = 1

const TORSO = [11, 12, 23, 24]

function torso(lms: Point3D[]): { x: number; y: number; size: number } | null {
  if (lms.length < 33) return null
  let x = 0
  let y = 0
  for (const i of TORSO) {
    x += lms[i].x / 4
    y += lms[i].y / 4
  }
  const size = Math.hypot((lms[11].x + lms[12].x - lms[23].x - lms[24].x) / 2, (lms[11].y + lms[12].y - lms[23].y - lms[24].y) / 2)
  return Number.isFinite(x + y + size) ? { x, y, size } : null
}

export class PeopleTracker {
  private tracks: Track[] = []

  update(landmarks: Point3D[][], worldLandmarks: Point3D[][], max: number, now: number): Person[] {
    this.tracks = this.tracks.filter((t) => t.id < max && now >= t.seenAt && now - t.seenAt <= HOLD_SECONDS)

    const bodies: Array<Omit<Person, 'id'>> = []
    landmarks.forEach((lms, i) => {
      const t = torso(lms)
      if (!t) return
      // MediaPipe can report one person twice: a body on top of one already listed is the same one.
      if (bodies.some((b) => Math.hypot(b.x - t.x, b.y - t.y) < 0.35 * Math.min(b.size, t.size))) return
      bodies.push({ landmarks: lms, worldLandmarks: worldLandmarks[i] ?? [], ...t })
    })

    // Nearest pairs first, so two people side by side don't trade ids.
    const pairs = bodies
      .flatMap((b, i) => this.tracks.map((t) => ({ i, t, d: Math.hypot(b.x - t.x, b.y - t.y), reach: Math.max(0.12, 1.2 * Math.max(b.size, t.size)) })))
      .filter((p) => p.d <= p.reach)
      .sort((p, q) => p.d - q.d)
    const idOf = new Map<number, number>()
    const taken = new Set<number>()
    for (const { i, t } of pairs) {
      if (idOf.has(i) || taken.has(t.id)) continue
      idOf.set(i, t.id)
      taken.add(t.id)
    }

    const people: Person[] = []
    bodies.forEach((b, i) => {
      let id = idOf.get(i)
      if (id === undefined) {
        // Ids still held for someone just lost go last.
        const held = new Set(this.tracks.map((t) => t.id))
        const ids = Array.from({ length: max }, (_, n) => n).filter((n) => !taken.has(n))
        id = ids.find((n) => !held.has(n)) ?? ids[0]
        if (id === undefined) return
        taken.add(id)
      }
      people.push({ id, ...b })
    })

    const seen = new Set(people.map((p) => p.id))
    this.tracks = [
      ...this.tracks.filter((t) => !seen.has(t.id)),
      ...people.map(({ id, x, y, size }) => ({ id, x, y, size, seenAt: now })),
    ]
    return people.sort((a, b) => a.id - b.id)
  }
}
