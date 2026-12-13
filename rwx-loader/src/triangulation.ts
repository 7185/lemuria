import {Quaternion, Vector3} from 'three'
import {Earcut} from 'three/src/extras/Earcut.js'

const _ctr = new Vector3()
const _q = new Quaternion()
const _x = new Vector3()
const _y = new Vector3()
const _tmp = new Vector3()
const _loopNormal = new Vector3()
const _curV = new Vector3()
const _nextV = new Vector3()

const X_UNIT = new Vector3(1, 0, 0)
const Z_UNIT = new Vector3(0, 0, 1)

function orient2d(coords: number[], a: number, b: number, c: number): number {
  const ax = coords[a * 2]
  const ay = coords[a * 2 + 1]
  return (
    (coords[b * 2] - ax) * (coords[c * 2 + 1] - ay) -
    (coords[b * 2 + 1] - ay) * (coords[c * 2] - ax)
  )
}

function shouldFlip(
  coords: number[],
  a: number,
  b: number,
  c: number,
  d: number,
  sign: number
): boolean {
  const dx = coords[d * 2]
  const dy = coords[d * 2 + 1]
  const ax = coords[a * 2] - dx
  const ay = coords[a * 2 + 1] - dy
  const bx = coords[b * 2] - dx
  const by = coords[b * 2 + 1] - dy
  const cx = coords[c * 2] - dx
  const cy = coords[c * 2 + 1] - dy

  const a2 = ax * ax + ay * ay
  const b2 = bx * bx + by * by
  const c2 = cx * cx + cy * cy
  const r2 = Math.max(a2, b2, c2)
  if (r2 === 0) {
    return false
  }

  // Strict convexity: flipped triangles (a, d, c) and (d, b, c) must keep the same winding
  const areaEps = 1e-12 * r2
  if (
    orient2d(coords, a, d, c) * sign <= areaEps ||
    orient2d(coords, d, b, c) * sign <= areaEps
  ) {
    return false
  }

  const det =
    a2 * (bx * cy - cx * by) -
    b2 * (ax * cy - cx * ay) +
    c2 * (ax * by - bx * ay)
  return det * sign > 1e-9 * r2 * r2
}

/**
 * Refine a 2D triangulation into a Constrained Delaunay Triangulation via Lawson edge-flipping.
 * Contour edges (including zero-width hole bridges) are constrained and never flipped.
 */
function lawsonEdgeFlip(
  coords: number[],
  tris: number[],
  loop: number[]
): void {
  const l = loop.length
  const numTris = tris.length / 3
  if (numTris < 2) {
    return
  }

  let maxV = 0
  for (let i = 0; i < l; i++) {
    if (loop[i] > maxV) maxV = loop[i]
  }
  const stride = maxV + 1
  const edgeKey = (u: number, v: number) =>
    u < v ? u * stride + v : v * stride + u

  const constrained = new Set<number>()
  for (let i = 0; i < l; i++) {
    constrained.add(edgeKey(loop[i], loop[(i + 1) % l]))
  }

  const halfEdges = new Map<number, number>()
  const setTriEdges = (t: number) => {
    const base = t * 3
    const i0 = tris[base]
    const i1 = tris[base + 1]
    const i2 = tris[base + 2]
    halfEdges.set(i0 * l + i1, base)
    halfEdges.set(i1 * l + i2, base + 1)
    halfEdges.set(i2 * l + i0, base + 2)
  }
  const clearTriEdges = (t: number) => {
    const base = t * 3
    const i0 = tris[base]
    const i1 = tris[base + 1]
    const i2 = tris[base + 2]
    if (halfEdges.get(i0 * l + i1) === base) halfEdges.delete(i0 * l + i1)
    if (halfEdges.get(i1 * l + i2) === base + 1) halfEdges.delete(i1 * l + i2)
    if (halfEdges.get(i2 * l + i0) === base + 2) halfEdges.delete(i2 * l + i0)
  }

  for (let t = 0; t < numTris; t++) {
    setTriEdges(t)
  }

  const maxFlips = numTris * numTris
  let flips = 0
  let changed = true

  while (changed && flips < maxFlips) {
    changed = false
    for (let t1 = 0; t1 < numTris && flips < maxFlips; t1++) {
      const base1 = t1 * 3
      for (let e1 = 0; e1 < 3; e1++) {
        const a = tris[base1 + e1]
        const b = tris[base1 + ((e1 + 1) % 3)]
        if (constrained.has(edgeKey(loop[a], loop[b]))) {
          continue
        }

        const oppHalfEdge = halfEdges.get(b * l + a)
        if (oppHalfEdge === undefined) {
          continue
        }

        const t2 = Math.floor(oppHalfEdge / 3)
        if (t2 === t1) {
          continue
        }
        const e2 = oppHalfEdge - t2 * 3
        const c = tris[base1 + ((e1 + 2) % 3)]
        const d = tris[t2 * 3 + ((e2 + 2) % 3)]

        const area = orient2d(coords, a, b, c)
        if (area === 0) {
          continue
        }
        const sign = area > 0 ? 1 : -1

        if (!shouldFlip(coords, a, b, c, d, sign)) {
          continue
        }

        clearTriEdges(t1)
        clearTriEdges(t2)
        tris[base1] = a
        tris[base1 + 1] = d
        tris[base1 + 2] = c
        tris[t2 * 3] = d
        tris[t2 * 3 + 1] = b
        tris[t2 * 3 + 2] = c
        setTriEdges(t1)
        setTriEdges(t2)

        flips++
        changed = true
        break
      }
    }
  }
}

/**
 * Perform polygon triangulation by projecting 3D vertices onto their best-fit 2D plane.
 * Uses Earcut followed by Lawson edge-flipping (Constrained Delaunay) by default.
 */
export function triangulateFaces(
  vertices: number[],
  loop: number[],
  useLawsonEdgeFlipping = true
): number[] {
  const l = loop.length

  // Compute centroid
  _ctr.set(0, 0, 0)
  for (let i = 0; i < l; i++) {
    const idx = loop[i] * 3
    _ctr.x += vertices[idx]
    _ctr.y += vertices[idx + 1]
    _ctr.z += vertices[idx + 2]
  }
  _ctr.multiplyScalar(1 / l)

  // Compute loop normal using Newell's Method
  _loopNormal.set(0, 0, 0)
  for (let i = 0; i < l; i++) {
    const curIdx = loop[i] * 3
    const nextIdx = loop[(i + 1) % l] * 3
    _curV.set(vertices[curIdx], vertices[curIdx + 1], vertices[curIdx + 2])
    _nextV.set(vertices[nextIdx], vertices[nextIdx + 1], vertices[nextIdx + 2])

    _loopNormal.x += (_curV.y - _nextV.y) * (_curV.z + _nextV.z)
    _loopNormal.y += (_curV.z - _nextV.z) * (_curV.x + _nextV.x)
    _loopNormal.z += (_curV.x - _nextV.x) * (_curV.y + _nextV.y)
  }
  _loopNormal.normalize()

  // Compute 2D projection basis
  _q.setFromUnitVectors(Z_UNIT, _loopNormal)
  _x.copy(X_UNIT).applyQuaternion(_q)
  _y.crossVectors(_x, _loopNormal).normalize()

  const coords: number[] = []
  for (let i = 0; i < l; i++) {
    const idx = loop[i] * 3
    _tmp.set(vertices[idx], vertices[idx + 1], vertices[idx + 2]).sub(_ctr)
    coords.push(_tmp.dot(_x), _tmp.dot(_y))
  }

  const tris = Earcut.triangulate(coords, [], 2)
  if (useLawsonEdgeFlipping) {
    lawsonEdgeFlip(coords, tris, loop)
  }

  return tris.map((id) => loop[id])
}
