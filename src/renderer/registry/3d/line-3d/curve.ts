import * as THREE from 'three'

/** The path through the points: a smooth curve, or straight from each to the next. */
export function curveOf(points: THREE.Vector3[], smooth: boolean, closed: boolean): THREE.Curve<THREE.Vector3> {
  if (smooth) return new THREE.CatmullRomCurve3(points, closed)
  const path = new THREE.CurvePath<THREE.Vector3>()
  const pts = closed ? [...points, points[0]] : points
  for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]))
  return path
}
