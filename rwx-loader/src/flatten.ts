import type {LineBasicMaterial, Material} from 'three'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LineSegments,
  Matrix4,
  Mesh,
  Vector4
} from 'three'
import type {FlattenContext} from './types.ts'
import {addWireframeBuckets, wireframeBucketKey} from './geometry.ts'

const _tmpVec4 = new Vector4()
const _tmpMat4 = new Matrix4()

function getOrAddMaterialIndex(ctx: FlattenContext, mat: Material): number {
  let index = ctx.materialMap.get(mat)
  if (index === undefined) {
    index = ctx.materials.length
    ctx.materialMap.set(mat, index)
    ctx.materials.push(mat)
    ctx.materialBuckets.push([])
  }
  return index
}

function mergeGeometryRecursive(
  group: Group,
  ctx: FlattenContext,
  transform: Matrix4 = group.matrix
): void {
  for (const child of group.children) {
    _tmpMat4.multiplyMatrices(transform, child.matrix)

    if (child instanceof Mesh && ctx.meshFilter(child)) {
      const indexAttr = child.geometry.getIndex()
      const posAttr = child.geometry.getAttribute('position')
      if (indexAttr == null || posAttr == null) {
        continue
      }

      const geometryIndices = indexAttr.array
      const originalVertices = posAttr.array
      const vertexOffset = ctx.positions.length / 3
      const vertexCount = originalVertices.length / 3

      for (let i = 0; i < vertexCount; i++) {
        _tmpVec4.set(
          originalVertices[i * 3],
          originalVertices[i * 3 + 1],
          originalVertices[i * 3 + 2],
          1
        )
        _tmpVec4.applyMatrix4(_tmpMat4)
        ctx.positions.push(_tmpVec4.x, _tmpVec4.y, _tmpVec4.z)
      }

      const uvAttr = child.geometry.getAttribute('uv')
      if (uvAttr === undefined) {
        for (let i = 0, l = vertexCount * 2; i < l; i++) {
          ctx.uvs.push(0)
        }
      } else {
        const uvArray = uvAttr.array
        for (let i = 0, l = uvArray.length; i < l; i++) {
          ctx.uvs.push(uvArray[i])
        }
      }

      const flipWinding = _tmpMat4.determinant() < 0
      const pushTriangles = (
        bucket: number[],
        start: number,
        end: number
      ): void => {
        if (flipWinding) {
          for (let k = start; k + 2 < end; k += 3) {
            bucket.push(
              geometryIndices[k] + vertexOffset,
              geometryIndices[k + 2] + vertexOffset,
              geometryIndices[k + 1] + vertexOffset
            )
          }
        } else {
          for (let k = start; k < end; k++) {
            bucket.push(geometryIndices[k] + vertexOffset)
          }
        }
      }

      if (Array.isArray(child.material)) {
        const localToGlobal: number[] = []
        for (const mat of child.material) {
          localToGlobal.push(getOrAddMaterialIndex(ctx, mat))
        }

        const taggedMaterials = child.userData.taggedMaterials as
          | Record<string, number[]>
          | undefined

        if (taggedMaterials !== undefined) {
          for (const [tag, ids] of Object.entries(taggedMaterials)) {
            if (ctx.taggedMaterials[tag] === undefined) {
              ctx.taggedMaterials[tag] = []
            }
            for (const id of ids) {
              const mappedId = localToGlobal[id]
              if (
                mappedId !== undefined &&
                !ctx.taggedMaterials[tag].includes(mappedId)
              ) {
                ctx.taggedMaterials[tag].push(mappedId)
              }
            }
          }
        }

        for (const g of child.geometry.groups) {
          const matIdx = g.materialIndex ?? 0
          const bucket = ctx.materialBuckets[localToGlobal[matIdx]]
          if (bucket === undefined) continue
          const end = Math.min(g.start + g.count, geometryIndices.length)
          pushTriangles(bucket, g.start, end)
        }
      } else {
        const bucket =
          ctx.materialBuckets[getOrAddMaterialIndex(ctx, child.material)]
        pushTriangles(bucket, 0, geometryIndices.length)
      }
    } else if (child instanceof LineSegments) {
      const posAttr = child.geometry.getAttribute('position')
      if (posAttr == null) {
        continue
      }
      const mat = (
        Array.isArray(child.material) ? child.material[0] : child.material
      ) as LineBasicMaterial
      const key = wireframeBucketKey(
        mat.color.getHex(),
        mat.opacity,
        mat.visible
      )
      let bucket = ctx.lineBuckets.get(key)
      if (bucket === undefined) {
        bucket = {positions: [], material: mat}
        ctx.lineBuckets.set(key, bucket)
      }
      const verts = posAttr.array
      const idxAttr = child.geometry.getIndex()
      const count = idxAttr != null ? idxAttr.count : posAttr.count
      for (let i = 0; i < count; i++) {
        const vi = (idxAttr != null ? idxAttr.array[i] : i) * 3
        _tmpVec4.set(verts[vi], verts[vi + 1], verts[vi + 2], 1)
        _tmpVec4.applyMatrix4(_tmpMat4)
        bucket.positions.push(_tmpVec4.x, _tmpVec4.y, _tmpVec4.z)
      }
    } else if (child instanceof Group && ctx.groupFilter(child)) {
      mergeGeometryRecursive(child, ctx, _tmpMat4.clone())
    }
  }
}

export function flattenGroup(
  group: Group,
  meshFilter: (mesh: Mesh) => boolean = () => true,
  groupFilter: (group: Group) => boolean = () => true
): Mesh {
  const ctx: FlattenContext = {
    bufferGeometry: new BufferGeometry(),
    positions: [],
    uvs: [],
    materials: [],
    materialMap: new Map(),
    materialBuckets: [],
    lineBuckets: new Map(),
    taggedMaterials: {},
    meshFilter,
    groupFilter
  }

  mergeGeometryRecursive(group, ctx)

  let totalIndices = 0
  for (const bucket of ctx.materialBuckets) {
    totalIndices += bucket.length
  }

  const vertexCount = ctx.positions.length / 3
  const indices =
    vertexCount > 65535
      ? new Uint32Array(totalIndices)
      : new Uint16Array(totalIndices)
  let offset = 0

  for (let matIdx = 0; matIdx < ctx.materialBuckets.length; matIdx++) {
    const bucket = ctx.materialBuckets[matIdx]
    if (bucket.length === 0) continue

    indices.set(bucket, offset)
    ctx.bufferGeometry.addGroup(offset, bucket.length, matIdx)
    offset += bucket.length
  }

  ctx.bufferGeometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(ctx.positions), 3)
  )
  ctx.bufferGeometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array(ctx.uvs), 2)
  )
  ctx.bufferGeometry.setIndex(new BufferAttribute(indices, 1))
  ctx.bufferGeometry.computeVertexNormals()

  const finalMesh = new Mesh(ctx.bufferGeometry, ctx.materials)
  if (ctx.materials.some((m) => m.opacity < 1)) {
    finalMesh.renderOrder = 1
  }
  finalMesh.userData.rwx = group.userData.rwx
  finalMesh.userData.taggedMaterials = ctx.taggedMaterials

  addWireframeBuckets(finalMesh, ctx.lineBuckets.values())

  return finalMesh
}
