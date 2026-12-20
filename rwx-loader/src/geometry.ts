import {
  BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  Vector2,
  Vector3
} from 'three'
import type {ParseContext, WireframeBucket} from './types.ts'
import {GeometrySampling, LightSampling, MaterialMode} from './constants.ts'
import {triangulateFaces} from './triangulation.ts'

const _aPos = new Vector3()
const _bPos = new Vector3()
const _cPos = new Vector3()
const _aUV = new Vector2()
const _bUV = new Vector2()
const _cUV = new Vector2()

export function clearGeometry(ctx: ParseContext): void {
  ctx.currentBufferGeometry = new BufferGeometry()
  ctx.currentBufferVertices = []
  ctx.currentBufferUVs = []
  ctx.currentBufferFaces = []

  ctx.currentBufferFaceCount = 0
  ctx.currentBufferGroupFirstFaceID = 0
  ctx.previousMaterialID = null
  ctx.wireframeBuckets.clear()
}

export function wireframeBucketKey(
  color: number,
  opacity: number,
  visible: boolean
): string {
  return `${color}_${Math.round(opacity * 1000)}_${+visible}`
}

export function addWireframeBuckets(
  target: Group | Mesh,
  buckets: Iterable<WireframeBucket>
): void {
  for (const {positions, material} of buckets) {
    if (positions.length === 0) continue
    const lineGeo = new BufferGeometry()
    lineGeo.setAttribute(
      'position',
      new BufferAttribute(new Float32Array(positions), 3)
    )
    target.add(new LineSegments(lineGeo, material))
  }
}

function getWireframeBucket(ctx: ParseContext): WireframeBucket {
  const rwxMat = ctx.materialTracker.currentRWXMaterial
  const color = rwxMat.getColorHexValue()
  const opacity = rwxMat.opacity
  const visible = rwxMat.materialmode !== MaterialMode.NONE
  const key = wireframeBucketKey(color, opacity, visible)

  let bucket = ctx.wireframeBuckets.get(key)
  if (bucket === undefined) {
    const material = new LineBasicMaterial({
      color,
      opacity,
      transparent: opacity < 1,
      visible
    })
    material.userData.collision = rwxMat.collision
    material.userData.rwx = {material: rwxMat.clone()}
    bucket = {positions: [], material}
    ctx.wireframeBuckets.set(key, bucket)
  }
  return bucket
}

function addWireframeLoop(ctx: ParseContext, ids: number[]): void {
  const n = ids.length
  if (n < 2) return
  const verts = ctx.currentBufferVertices
  const out = getWireframeBucket(ctx).positions
  for (let i = 0; i < n; i++) {
    const a = ids[i] * 3
    const b = ids[(i + 1) % n] * 3
    out.push(
      verts[a],
      verts[a + 1],
      verts[a + 2],
      verts[b],
      verts[b + 1],
      verts[b + 2]
    )
  }
}

function hasCurrentInvalidNormals(ctx: ParseContext, faces: number[]): boolean {
  if (ctx.currentBufferFaces.length === 0) {
    return false
  }

  const tmpBufferGeometry = new BufferGeometry()
  tmpBufferGeometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(ctx.currentBufferVertices), 3)
  )
  tmpBufferGeometry.setIndex([...ctx.currentBufferFaces, ...faces])
  tmpBufferGeometry.computeVertexNormals()

  let invalid = false
  if (tmpBufferGeometry.hasAttribute('normal')) {
    const normals = tmpBufferGeometry.getAttribute('normal').array
    for (let i = 0; i < normals.length; i += 3) {
      if (!faces.includes(i / 3)) continue
      const nx = normals[i]
      const ny = normals[i + 1]
      const nz = normals[i + 2]
      if (nx * nx + ny * ny + nz * nz === 0) {
        invalid = true
        break
      }
    }
  }

  tmpBufferGeometry.dispose()
  return invalid
}

export function makeMeshToCurrentGroup(ctx: ParseContext): void {
  addWireframeBuckets(ctx.currentGroup, ctx.wireframeBuckets.values())
  ctx.wireframeBuckets.clear()

  if (ctx.currentBufferFaceCount > 0) {
    commitBufferGeometryGroup(ctx, true)
  }

  if (ctx.currentBufferFaces.length === 0) {
    ctx.taggedMaterials = {}
    return
  }

  ctx.currentBufferGeometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(ctx.currentBufferVertices), 3)
  )
  ctx.currentBufferGeometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array(ctx.currentBufferUVs), 2)
  )
  ctx.currentBufferGeometry.setIndex(ctx.currentBufferFaces)
  ctx.currentBufferGeometry.computeVertexNormals()

  const committed = ctx.materialTracker.getCommittedMaterialList()
  for (const res of committed) {
    ctx.loadingPromises.push(...res.loadingPromises)
  }

  const materials = committed.map((res) => res.threeMat)
  const mesh = new Mesh(ctx.currentBufferGeometry, materials)
  if (materials.some((m) => m.opacity < 1)) {
    mesh.renderOrder = 1
  }
  mesh.userData.taggedMaterials = ctx.taggedMaterials
  ctx.currentGroup.add(mesh)

  clearMaterialTag(ctx)
  clearMaterialRatio(ctx)
  ctx.taggedMaterials = {}
}

function commitBufferGeometryGroup(ctx: ParseContext, flushOnly = false): void {
  if (ctx.currentBufferFaceCount > 0 && ctx.previousMaterialID !== null) {
    ctx.currentBufferGeometry.addGroup(
      ctx.currentBufferGroupFirstFaceID,
      ctx.currentBufferFaceCount * 3,
      ctx.previousMaterialID
    )
  }

  ctx.materialTracker.commitMaterials()

  ctx.previousMaterialID = flushOnly
    ? null
    : ctx.materialTracker.getCurrentMaterialID()
  ctx.currentBufferGroupFirstFaceID += ctx.currentBufferFaceCount * 3
  ctx.currentBufferFaceCount = 0
}

export function addTriangle(
  ctx: ParseContext,
  a: number,
  b: number,
  c: number
): void {
  if (
    ctx.materialTracker.currentRWXMaterial.geometrysampling ===
    GeometrySampling.WIREFRAME
  ) {
    addWireframeLoop(ctx, [a, b, c])
    return
  }

  if (ctx.materialTracker.getCurrentMaterialID() !== ctx.previousMaterialID) {
    commitBufferGeometryGroup(ctx)
  }

  ctx.currentBufferFaceCount++
  ctx.currentBufferFaces.push(a, b, c)
}

export function addQuad(
  ctx: ParseContext,
  a: number,
  b: number,
  c: number,
  d: number
): void {
  if (
    ctx.materialTracker.currentRWXMaterial.geometrysampling ===
    GeometrySampling.WIREFRAME
  ) {
    addWireframeLoop(ctx, [a, b, c, d])
    return
  }

  if (ctx.materialTracker.getCurrentMaterialID() !== ctx.previousMaterialID) {
    commitBufferGeometryGroup(ctx)
  }

  const verts = ctx.currentBufferVertices

  const acx = verts[a * 3] - verts[c * 3]
  const acy = verts[a * 3 + 1] - verts[c * 3 + 1]
  const acz = verts[a * 3 + 2] - verts[c * 3 + 2]
  const bdx = verts[b * 3] - verts[d * 3]
  const bdy = verts[b * 3 + 1] - verts[d * 3 + 1]
  const bdz = verts[b * 3 + 2] - verts[d * 3 + 2]
  const cutAC =
    acx * acx + acy * acy + acz * acz < bdx * bdx + bdy * bdy + bdz * bdz

  ctx.currentBufferFaceCount += 2

  if (
    ctx.correctInvalidNormals &&
    ctx.materialTracker.currentRWXMaterial.lightsampling !==
      LightSampling.FACET &&
    hasCurrentInvalidNormals(
      ctx,
      cutAC ? [a, b, c, a, c, d] : [a, b, d, b, c, d]
    )
  ) {
    const base = ctx.currentBufferVertices.length / 3
    for (const id of [a, b, c, d]) {
      ctx.currentBufferVertices.push(
        verts[id * 3],
        verts[id * 3 + 1],
        verts[id * 3 + 2]
      )
      ctx.currentBufferUVs.push(
        ctx.currentBufferUVs[id * 2],
        ctx.currentBufferUVs[id * 2 + 1]
      )
    }

    if (cutAC) {
      ctx.currentBufferFaces.push(
        base,
        base + 1,
        base + 2,
        base,
        base + 2,
        base + 3
      )
    } else {
      ctx.currentBufferFaces.push(
        base,
        base + 1,
        base + 3,
        base + 1,
        base + 2,
        base + 3
      )
    }
  } else if (cutAC) {
    ctx.currentBufferFaces.push(a, b, c, a, c, d)
  } else {
    ctx.currentBufferFaces.push(a, b, d, b, c, d)
  }
}

export function addPolygon(
  ctx: ParseContext,
  indices: number[],
  tag?: number
): void {
  if (
    ctx.materialTracker.currentRWXMaterial.geometrysampling ===
    GeometrySampling.WIREFRAME
  ) {
    addWireframeLoop(ctx, indices)
    return
  }

  const previousLightSampling =
    ctx.materialTracker.currentRWXMaterial.lightsampling
  ctx.materialTracker.currentRWXMaterial.lightsampling = LightSampling.FACET
  ctx.materialTracker.cachedMaterialID = null

  if (tag !== undefined) {
    commitMaterialTag(ctx, tag)
  }

  if (ctx.materialTracker.getCurrentMaterialID() !== ctx.previousMaterialID) {
    commitBufferGeometryGroup(ctx)
  }

  const newFaces = triangulateFaces(
    ctx.currentBufferVertices,
    indices,
    ctx.useLawsonEdgeFlipping
  )

  for (let lf = 0; lf < newFaces.length; lf += 3) {
    ctx.currentBufferFaceCount++
    ctx.currentBufferFaces.push(
      newFaces[lf],
      newFaces[lf + 1],
      newFaces[lf + 2]
    )
  }

  if (tag !== undefined) {
    clearMaterialTag(ctx)
  }
  ctx.materialTracker.currentRWXMaterial.lightsampling = previousLightSampling
  ctx.materialTracker.cachedMaterialID = null
}

function addPrimitiveMesh(
  ctx: ParseContext,
  positions: number[],
  uvs: number[],
  indices: number[]
): void {
  const bufferGeometry = new BufferGeometry()
  bufferGeometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(positions), 3)
  )
  bufferGeometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array(uvs), 2)
  )
  bufferGeometry.setIndex(indices)

  if (
    ctx.materialTracker.currentRWXMaterial.geometrysampling ===
    GeometrySampling.WIREFRAME
  ) {
    const edges = new EdgesGeometry(bufferGeometry)
    bufferGeometry.dispose()
    const lines = new LineSegments(edges, getWireframeBucket(ctx).material)
    lines.applyMatrix4(ctx.currentTransform)
    ctx.currentGroup.add(lines)
    return
  }

  bufferGeometry.addGroup(0, indices.length, 0)
  bufferGeometry.computeVertexNormals()

  const matRes = ctx.materialTracker.getCurrentMaterial()
  ctx.loadingPromises.push(...matRes.loadingPromises)

  const mesh = new Mesh(bufferGeometry, [matRes.threeMat])
  if (matRes.threeMat.opacity < 1) {
    mesh.renderOrder = 1
  }
  mesh.userData.taggedMaterials = {}
  mesh.applyMatrix4(ctx.currentTransform)
  ctx.currentGroup.add(mesh)
}

function makeVertexCircle(
  h: number,
  r: number,
  n: number,
  v: number | null = null
): [number[], number[]] {
  const positions: number[] = []
  const uvs: number[] = []
  const deltaRad = (Math.PI * 2) / n

  for (let i = 0; i < n; i++) {
    const angle = deltaRad * i
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    positions.push(r * c, h, -r * s)

    if (v === null) {
      uvs.push((c + 1) / 2, (s + 1) / 2)
    } else {
      uvs.push(i / n, v)
    }
  }

  return [positions, uvs]
}

function weaveRing(
  index: number[],
  bottomStart: number,
  topStart: number,
  nbSides: number
): void {
  for (let i = 0; i < nbSides; i++) {
    const next = (i + 1) % nbSides
    index.push(
      topStart + i,
      bottomStart + i,
      bottomStart + next,
      topStart + i,
      bottomStart + next,
      topStart + next
    )
  }
}

function weaveCap(
  index: number[],
  poleID: number,
  ringStart: number,
  nbSides: number,
  invert = false
): void {
  for (let i = 0; i < nbSides; i++) {
    const next = (i + 1) % nbSides
    if (invert) {
      index.push(poleID, ringStart + next, ringStart + i)
    } else {
      index.push(poleID, ringStart + i, ringStart + next)
    }
  }
}

export function addBlock(
  ctx: ParseContext,
  w: number,
  h: number,
  d: number
): void {
  const previousLightSampling =
    ctx.materialTracker.currentRWXMaterial.lightsampling
  ctx.materialTracker.currentRWXMaterial.lightsampling = LightSampling.FACET

  const hw = w / 2
  const hh = h / 2
  const hd = d / 2
  addPrimitiveMesh(
    ctx,
    [
      -hw,
      hh,
      -hd,
      hw,
      hh,
      -hd,
      hw,
      hh,
      hd,
      -hw,
      hh,
      hd,
      -hw,
      -hh,
      -hd,
      hw,
      -hh,
      -hd,
      hw,
      -hh,
      hd,
      -hw,
      -hh,
      hd
    ],
    [0, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 0, 0, 1, 0],
    [
      0, 3, 1, 1, 3, 2, 0, 4, 3, 3, 4, 7, 3, 6, 2, 3, 7, 6, 6, 7, 5, 5, 7, 4, 1,
      5, 0, 0, 5, 4, 2, 5, 1, 6, 5, 2
    ]
  )

  ctx.materialTracker.currentRWXMaterial.lightsampling = previousLightSampling
}

export function addCone(
  ctx: ParseContext,
  h: number,
  r: number,
  nbSides: number
): void {
  if (nbSides < 3) return
  const [positions, uvs] = makeVertexCircle(0, r, nbSides)
  positions.push(0, h, 0)
  uvs.push(0.5, 0.5)

  const index: number[] = []
  weaveCap(index, nbSides, 0, nbSides)
  addPrimitiveMesh(ctx, positions, uvs, index)
}

export function addCylinder(
  ctx: ParseContext,
  h: number,
  br: number,
  tr: number,
  nbSides: number
): void {
  if (nbSides < 3) return
  const [positions, uvs] = makeVertexCircle(0, br, nbSides, 1)
  const [topPos, topUvs] = makeVertexCircle(h, tr, nbSides, 0)
  positions.push(...topPos)
  uvs.push(...topUvs)

  const index: number[] = []
  weaveRing(index, 0, nbSides, nbSides)
  addPrimitiveMesh(ctx, positions, uvs, index)
}

export function addDisc(
  ctx: ParseContext,
  h: number,
  r: number,
  nbSides: number
): void {
  if (nbSides < 3) return
  const [positions, uvs] = makeVertexCircle(h, r, nbSides)
  const index: number[] = []
  for (let i = 1; i < nbSides - 1; i++) {
    index.push(0, i, i + 1)
  }
  addPrimitiveMesh(ctx, positions, uvs, index)
}

export function addHemisphere(ctx: ParseContext, r: number, n: number): void {
  if (n < 2) return
  const nbSides = n * 4
  const deltaRad = Math.PI / (n * 2)
  const [positions, uvs] = makeVertexCircle(0, r, nbSides, 1)
  const index: number[] = []

  let prevRing = 0
  for (let h = 1; h < n; h++) {
    const curRing = prevRing + nbSides
    const nH = Math.sin(deltaRad * h)
    const [ringPos, ringUvs] = makeVertexCircle(
      nH * r,
      Math.cos(deltaRad * h) * r,
      nbSides,
      1 - nH
    )
    positions.push(...ringPos)
    uvs.push(...ringUvs)
    weaveRing(index, prevRing, curRing, nbSides)
    prevRing = curRing
  }

  positions.push(0, r, 0)
  uvs.push(0.5, 0)
  weaveCap(index, positions.length / 3 - 1, prevRing, nbSides)
  addPrimitiveMesh(ctx, positions, uvs, index)
}

export function addSphere(ctx: ParseContext, r: number, n: number): void {
  if (n < 2) return
  const nbSides = n * 4
  const deltaRad = Math.PI / (n * 2)
  const positions = [0, -r, 0]
  const uvs = [0.5, 1]
  const index: number[] = []

  let prevRing = 1
  for (let h = -n + 1; h < n; h++) {
    const nH = Math.sin(deltaRad * h)
    const [ringPos, ringUvs] = makeVertexCircle(
      nH * r,
      Math.cos(deltaRad * h) * r,
      nbSides,
      (1 - nH) / 2
    )
    positions.push(...ringPos)
    uvs.push(...ringUvs)

    if (h === -n + 1) {
      weaveCap(index, 0, prevRing, nbSides, true)
    } else {
      const curRing = prevRing + nbSides
      weaveRing(index, prevRing, curRing, nbSides)
      prevRing = curRing
    }
  }

  positions.push(0, r, 0)
  uvs.push(0.5, 0)
  weaveCap(index, positions.length / 3 - 1, prevRing, nbSides)
  addPrimitiveMesh(ctx, positions, uvs, index)
}

export function pushCurrentGroup(ctx: ParseContext): void {
  const group = new Group()
  group.userData.rwx = {}
  group.applyMatrix4(ctx.currentTransform)
  ctx.currentGroup.add(group)
  ctx.currentGroup = group
  ctx.currentTransform = new Matrix4()
}

export function popCurrentGroup(ctx: ParseContext): void {
  ctx.currentTransform = ctx.currentGroup.matrix.clone()
  if (ctx.currentGroup.parent instanceof Group) {
    ctx.currentGroup = ctx.currentGroup.parent
  }
}

export function pushCurrentMaterial(ctx: ParseContext): void {
  ctx.materialStack.push(ctx.materialTracker.currentRWXMaterial)
  ctx.materialTracker.currentRWXMaterial =
    ctx.materialTracker.currentRWXMaterial.clone()
  ctx.materialTracker.clearCurrentMaterialList(
    ctx.materialTracker.currentRWXMaterial
  )
}

export function popCurrentMaterial(ctx: ParseContext): void {
  const prev = ctx.materialStack.pop()
  if (prev !== undefined) {
    ctx.materialTracker.currentRWXMaterial = prev
  }
  ctx.materialTracker.clearCurrentMaterialList(
    ctx.materialTracker.currentRWXMaterial
  )
}

export function saveCurrentTransform(ctx: ParseContext): void {
  ctx.transformSaves.push(ctx.currentTransform.clone())
}

export function loadCurrentTransform(ctx: ParseContext): void {
  ctx.currentTransform = ctx.transformSaves.pop() ?? new Matrix4()
}

export function commitMaterialTag(ctx: ParseContext, tag: number): void {
  if (
    ctx.materialTracker.currentRWXMaterial.geometrysampling ===
    GeometrySampling.WIREFRAME
  ) {
    return
  }
  ctx.materialTracker.currentRWXMaterial.tag = tag
  ctx.materialTracker.cachedMaterialID = null

  const key = tag.toString()
  ctx.taggedMaterials[key] ??= []

  const matId = ctx.materialTracker.getCurrentMaterialID()
  if (!ctx.taggedMaterials[key].includes(matId)) {
    ctx.taggedMaterials[key].push(matId)
  }
}

export function clearMaterialTag(ctx: ParseContext): void {
  ctx.materialTracker.currentRWXMaterial.tag = 0
  ctx.materialTracker.cachedMaterialID = null
}

export function setMaterialRatio(
  ctx: ParseContext,
  a: number,
  b: number,
  c: number,
  isQuad = false
): void {
  const verts = ctx.currentBufferVertices
  const uvs = ctx.currentBufferUVs
  _aPos.set(verts[a * 3], verts[a * 3 + 1], verts[a * 3 + 2])
  _bPos.set(verts[b * 3], verts[b * 3 + 1], verts[b * 3 + 2])
  _cPos.set(verts[c * 3], verts[c * 3 + 1], verts[c * 3 + 2])
  _aUV.set(uvs[a * 2], uvs[a * 2 + 1])
  _bUV.set(uvs[b * 2], uvs[b * 2 + 1])
  _cUV.set(uvs[c * 2], uvs[c * 2 + 1])

  const maxU = Math.max(_aUV.x, _bUV.x, _cUV.x)
  const minU = Math.min(_aUV.x, _bUV.x, _cUV.x)
  const maxV = Math.max(_aUV.y, _bUV.y, _cUV.y)
  const minV = Math.min(_aUV.y, _bUV.y, _cUV.y)
  const midU = (maxU + minU) / 2

  // Identify the right-angle vertex as the one opposite the longest edge (hypotenuse)
  let rightV = _cPos
  let rightUV = _cUV
  let hyp0 = _aPos
  let hyp1 = _bPos
  let hypUV0 = _aUV
  let sqrdHyp = _aPos.distanceToSquared(_bPos)

  const acSqrd = _aPos.distanceToSquared(_cPos)
  if (acSqrd > sqrdHyp) {
    sqrdHyp = acSqrd
    rightV = _bPos
    rightUV = _bUV
    hyp0 = _aPos
    hyp1 = _cPos
    hypUV0 = _aUV
  }

  if (_bPos.distanceToSquared(_cPos) > sqrdHyp) {
    rightV = _aPos
    rightUV = _aUV
    hyp0 = _bPos
    hyp1 = _cPos
    hypUV0 = _bUV
  }

  let width = 1
  let height = 1
  if (rightUV.x !== midU) {
    const hyp0IsWidth = rightUV.x < midU ? hypUV0.x > midU : hypUV0.x < midU
    width = rightV.distanceTo(hyp0IsWidth ? hyp0 : hyp1)
    height = rightV.distanceTo(hyp0IsWidth ? hyp1 : hyp0)
  }

  const rawRatio = width / (maxU - minU) / (height / (maxV - minV))
  const ratio = Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 1
  if (isQuad) {
    ctx.quadRatioHint ??= ratio
    ctx.materialTracker.currentRWXMaterial.ratio = ctx.quadRatioHint
  } else {
    ctx.triangleRatioHint ??= ratio
    ctx.materialTracker.currentRWXMaterial.ratio = ctx.triangleRatioHint
  }

  ctx.materialTracker.cachedMaterialID = null
}

export function clearMaterialRatio(ctx: ParseContext): void {
  ctx.materialTracker.currentRWXMaterial.ratio = 1
  ctx.materialTracker.cachedMaterialID = null
}
