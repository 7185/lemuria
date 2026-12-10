import poly2tri from 'poly2tri'
import {Quaternion, Vector3} from 'three'
import {Earcut} from 'three/src/extras/Earcut.js'

const {SweepContext} = poly2tri

interface IndexedPoint {
  x: number
  y: number
  id: number
}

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

/**
 * Perform polygon triangulation by projecting 3D vertices onto their best-fit 2D plane.
 * Uses poly2tri (Constrained Delaunay) by default with Earcut as fallback.
 */
export function triangulateFaces(
  vertices: number[],
  loop: number[],
  objectName: string,
  forceEarcut = false,
  verboseWarning = false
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

  let poly2triData: IndexedPoint[] | null = null
  if (!forceEarcut) {
    poly2triData = []
    for (let i = 0; i < l; i++) {
      const idx = loop[i] * 3
      _tmp.set(vertices[idx], vertices[idx + 1], vertices[idx + 2]).sub(_ctr)
      poly2triData.push({x: _tmp.dot(_x), y: _tmp.dot(_y), id: loop[i]})
    }

    try {
      const swctx = new SweepContext(poly2triData)
      swctx.triangulate()
      const faces: number[] = []
      for (const tri of swctx.getTriangles()) {
        const p0 = tri.getPoint(0) as unknown as IndexedPoint
        const p1 = tri.getPoint(1) as unknown as IndexedPoint
        const p2 = tri.getPoint(2) as unknown as IndexedPoint
        faces.push(p0.id, p1.id, p2.id)
      }
      return faces
    } catch (e) {
      if (verboseWarning) {
        console.warn(
          `Could not use poly2tri here for ${objectName} (falling back to Earcut): ${String(e)}`
        )
      }
    }
  }

  const earcutData: number[] = []
  if (poly2triData != null) {
    for (const p of poly2triData) {
      earcutData.push(p.x, p.y)
    }
  } else {
    for (let i = 0; i < l; i++) {
      const idx = loop[i] * 3
      _tmp.set(vertices[idx], vertices[idx + 1], vertices[idx + 2]).sub(_ctr)
      earcutData.push(_tmp.dot(_x), _tmp.dot(_y))
    }
  }

  return Earcut.triangulate(earcutData, [], 2).map((id) => loop[id])
}
