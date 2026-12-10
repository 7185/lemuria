import type {
  BufferAttribute,
  InterleavedBufferAttribute,
  Object3D,
  Side
} from 'three'
import type {MeshBVH} from 'three-mesh-bvh'
import {
  BackSide,
  Box3,
  BoxGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Ray,
  Triangle,
  Vector3
} from 'three'
import type {WorkerService} from '../worker/worker.service'
import {environment} from '../../environments/environment'
import {COLORS} from '../utils/constants'

interface SolidGroup {
  start: number
  count: number
  side: Side
}

interface SolidMeshEntry {
  posAttr: BufferAttribute | InterleavedBufferAttribute
  idxAttr: BufferAttribute
  matrix: Matrix4
  groups: SolidGroup[]
  indexCount: number
}

const playerBoxSide = environment.world.collider.boxSide
const playerHalfSide = environment.world.collider.boxSide / 2
const playerClimbHeight = environment.world.collider.climbHeight

export class PlayerCollider {
  private static bvhQueue: Group[] = []
  private static bvhRunning = false
  private static bvhTmpVec = new Vector3()

  boxHeight: number
  colliderBox: Group
  boxMaterial = new MeshBasicMaterial({
    color: COLORS.green,
    wireframe: true
  })

  boxCollision = false
  feetCollision = false
  climbHeight: number | null = null

  private mainBox = new Box3()
  private topBox = new Box3()
  private bottomBox = new Box3()
  private rays: Ray[]
  private currentPos = new Vector3()
  private stepDelta = new Vector3()
  private stepPosY = 0
  private currentOffsetY = 0

  private tmpLocalPos = new Vector3()
  private tmpNormal = new Vector3()
  private tmpTri = new Triangle()
  private tmpIntersect = new Vector3()
  private tmpBestIntersect = new Vector3()

  private readonly shapecastCallbacks = {
    intersectsBounds: (box: Box3) => box.intersectsBox(this.mainBox),
    intersectsTriangle: (tri: Triangle) => {
      tri.getNormal(this.tmpNormal)
      if (this.stepDelta.dot(this.tmpNormal) < 0) {
        if (this.topBox.intersectsTriangle(tri)) {
          this.boxCollision = true
          this.boxMaterial.color.setHex(COLORS.red)
        }

        if (this.bottomBox.intersectsTriangle(tri)) {
          this.feetCollision = true
        }
      }

      const rayHit = this.raysIntersectTriangle(tri)
      if (rayHit != null) {
        const worldY = rayHit.y + this.currentOffsetY
        if (worldY > this.stepPosY) {
          if (!this.boxCollision) {
            this.boxMaterial.color.setHex(COLORS.yellow)
          }
          if (this.climbHeight == null || this.climbHeight < worldY) {
            this.climbHeight = worldY
          }
        }
      }
    }
  }

  constructor(boxHeight: number, pos = new Vector3()) {
    // We need to ensure the total collider height doesn't go too low
    this.boxHeight = Math.max(boxHeight, playerClimbHeight + 0.1)

    const downward = new Vector3(0, -1, 0)
    this.rays = [
      new Ray(new Vector3(), downward),
      new Ray(new Vector3(), downward),
      new Ray(new Vector3(), downward),
      new Ray(new Vector3(), downward),
      new Ray(new Vector3(), downward)
    ]
    this.copyPos(pos)
  }

  static async queueChunkBVH(chunk: Group, workerSvc: WorkerService) {
    if (!this.bvhQueue.includes(chunk)) {
      this.bvhQueue.push(chunk)
    }
    if (this.bvhRunning) {
      return
    }
    this.bvhRunning = true
    try {
      while (this.bvhQueue.length > 0) {
        await this.updateChunkBVH(this.bvhQueue.shift()!, workerSvc)
      }
    } finally {
      this.bvhRunning = false
    }
  }

  createBoundingBox(boxHeight: number, position: Vector3) {
    const boundingBox = new Group()
    boundingBox.name = 'boundingBox'
    const mainBoxGeometry = new BoxGeometry(
      playerBoxSide,
      boxHeight,
      playerBoxSide
    )
    const topBoxGeometry = new BoxGeometry(
      playerBoxSide,
      boxHeight - playerClimbHeight,
      playerBoxSide
    )
    const bottomBoxGeometry = new BoxGeometry(
      playerBoxSide,
      playerClimbHeight,
      playerBoxSide
    )
    const materials = Array(6).fill(this.boxMaterial)
    const mainBox = new Mesh(mainBoxGeometry, materials)
    const topBox = new Mesh(topBoxGeometry, materials)
    const bottomBox = new Mesh(bottomBoxGeometry, materials)

    topBox.position.set(0, (boxHeight - (boxHeight - playerClimbHeight)) / 2, 0)
    bottomBox.position.set(0, (playerClimbHeight - boxHeight) / 2, 0)
    boundingBox.add(mainBox, topBox, bottomBox)
    boundingBox.position.set(position.x, position.y + boxHeight / 2, position.z)
    boundingBox.userData.mainBox = mainBox
    boundingBox.userData.topBox = topBox
    boundingBox.userData.bottomBox = bottomBox
    this.colliderBox = boundingBox
  }

  resetStep(pos: Vector3, delta: Vector3): void {
    this.currentPos.copy(pos)
    this.stepDelta.copy(delta)
    this.stepPosY = pos.y
    this.boxCollision = false
    this.feetCollision = false
    this.climbHeight = null
    this.boxMaterial.color.setHex(COLORS.green)
  }

  testBoundsTree(
    boundsTree: MeshBVH | null | undefined,
    offset: Vector3
  ): void {
    if (boundsTree == null) {
      return
    }
    this.currentOffsetY = offset.y
    this.tmpLocalPos.subVectors(this.currentPos, offset)
    this.setBoxesAt(this.tmpLocalPos)
    boundsTree.shapecast(this.shapecastCallbacks)
  }

  copyPos(pos: Vector3): void {
    this.currentPos.copy(pos)
    this.setBoxesAt(this.currentPos)
  }

  intersectsProp(box: Box3, delta: Vector3, prop: Group): boolean {
    const isMovingProp = prop.userData.animation?.move != null
    const hasDelta = delta.lengthSq() > 0
    if (!hasDelta && !isMovingProp) {
      return false
    }

    let hasMesh = false
    let hit = false
    prop.traverse((child: Object3D) => {
      if (hit || !(child instanceof Mesh)) {
        return
      }
      const posAttr = child.geometry.getAttribute('position')
      const idxAttr = child.geometry.getIndex()
      if (!posAttr || !idxAttr?.count) {
        return
      }
      hasMesh = true
      child.updateWorldMatrix(true, false)
      const worldMatrix = child.matrixWorld
      const detNeg = worldMatrix.determinant() < 0
      const srcIdx = idxAttr.array
      const groups = PlayerCollider.getSolidGroups(child, idxAttr.count)

      for (const {start, count, side} of groups) {
        const flip = detNeg !== (side === BackSide)
        const end = start + count - (count % 3)
        for (let i = start; i < end; i += 3) {
          this.tmpTri.a.fromBufferAttribute(posAttr, srcIdx[i])
          this.tmpTri.b.fromBufferAttribute(
            posAttr,
            srcIdx[flip ? i + 2 : i + 1]
          )
          this.tmpTri.c.fromBufferAttribute(
            posAttr,
            srcIdx[flip ? i + 1 : i + 2]
          )
          this.tmpTri.a.applyMatrix4(worldMatrix)
          this.tmpTri.b.applyMatrix4(worldMatrix)
          this.tmpTri.c.applyMatrix4(worldMatrix)

          if (side !== DoubleSide && hasDelta) {
            this.tmpTri.getNormal(this.tmpNormal)
            if (delta.dot(this.tmpNormal) >= 0) {
              continue
            }
          }
          if (box.intersectsTriangle(this.tmpTri)) {
            hit = true
            return
          }
        }
      }
    })

    return hasMesh ? hit : true
  }

  private static async updateChunkBVH(chunk: Group, workerSvc: WorkerService) {
    if (!chunk.parent?.parent) {
      return
    }
    try {
      const buffers = this.extractCollisionBuffers(chunk)
      // If the mesh is empty (no faces): we don't need a bounds tree
      if (!buffers) {
        chunk.parent.userData.boundsTree = null
        chunk.parent.visible = true
        return
      }
      const boundsTree = await workerSvc.computeBVH(
        buffers.positions,
        buffers.indices
      )
      if (!chunk.parent?.parent) {
        return
      }
      chunk.parent.userData.boundsTree = boundsTree
      chunk.parent.visible = true
    } catch (error) {
      console.error('Error computing chunk BVH:', error)
    }
  }

  private static extractCollisionBuffers(chunk: Group): {
    positions: Float32Array
    indices: Uint16Array | Uint32Array
  } | null {
    chunk.updateMatrix()
    const entries: SolidMeshEntry[] = []
    this.collectSolidMeshes(chunk, chunk.matrix, entries)
    if (entries.length === 0) {
      return null
    }

    let totalVertices = 0
    let totalIndices = 0
    for (const entry of entries) {
      totalVertices += entry.posAttr.count
      totalIndices += entry.indexCount
    }

    const positions = new Float32Array(totalVertices * 3)
    const indices =
      totalVertices > 65535
        ? new Uint32Array(totalIndices)
        : new Uint16Array(totalIndices)

    let vertexOffset = 0
    let indexOffset = 0
    for (const entry of entries) {
      this.writeVertices(entry.posAttr, entry.matrix, positions, vertexOffset)
      indexOffset = this.writeIndices(
        entry.idxAttr,
        entry.groups,
        entry.matrix.determinant() < 0,
        vertexOffset,
        indices,
        indexOffset
      )
      vertexOffset += entry.posAttr.count
    }
    return {positions, indices}
  }

  private static collectSolidMeshes(
    obj: Object3D,
    parentMatrix: Matrix4,
    out: SolidMeshEntry[]
  ) {
    for (const child of obj.children) {
      if (
        child.userData?.notSolid === true ||
        child.userData?.animation?.move != null ||
        child.userData?.animation?.rotate != null
      ) {
        continue
      }
      if (child.matrixAutoUpdate) {
        child.updateMatrix()
      }
      const matrix = new Matrix4().multiplyMatrices(parentMatrix, child.matrix)
      if (child instanceof Mesh) {
        const posAttr = child.geometry.getAttribute('position')
        const idxAttr = child.geometry.getIndex()
        if (!posAttr || !idxAttr?.count) {
          continue
        }
        const groups = this.getSolidGroups(child, idxAttr.count)
        const indexCount = groups.reduce((sum, g) => {
          const triCount = g.count - (g.count % 3)
          return sum + (g.side === DoubleSide ? triCount * 2 : triCount)
        }, 0)
        if (indexCount > 0) {
          out.push({posAttr, idxAttr, matrix, groups, indexCount})
        }
      } else if (child instanceof Group) {
        this.collectSolidMeshes(child, matrix, out)
      }
    }
  }

  private static getSolidGroups(mesh: Mesh, idxCount: number): SolidGroup[] {
    const rawGroups = mesh.geometry.groups.length
      ? mesh.geometry.groups
      : [{start: 0, count: idxCount, materialIndex: 0}]
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]
    const solid: SolidGroup[] = []
    for (const group of rawGroups) {
      const mat = materials[group.materialIndex ?? 0]
      if (mat?.userData?.collision === false || mat?.visible === false) {
        continue
      }
      solid.push({
        start: group.start,
        count: group.count,
        side: mat?.side ?? FrontSide
      })
    }
    return solid
  }

  private static writeVertices(
    posAttr: BufferAttribute | InterleavedBufferAttribute,
    matrix: Matrix4,
    out: Float32Array,
    vertexOffset: number
  ) {
    const src = posAttr.array
    let dst = vertexOffset * 3
    for (let i = 0; i < posAttr.count; i++) {
      const idx = i * 3
      this.bvhTmpVec
        .set(src[idx], src[idx + 1], src[idx + 2])
        .applyMatrix4(matrix)
      out[dst++] = this.bvhTmpVec.x
      out[dst++] = this.bvhTmpVec.y
      out[dst++] = this.bvhTmpVec.z
    }
  }

  private static writeIndices(
    idxAttr: BufferAttribute,
    groups: SolidGroup[],
    detNeg: boolean,
    vertexOffset: number,
    out: Uint16Array | Uint32Array,
    indexOffset: number
  ): number {
    const src = idxAttr.array
    for (const {start, count, side} of groups) {
      const flip = detNeg !== (side === BackSide)
      const end = start + count - (count % 3)
      for (let i = start; i < end; i += 3) {
        const a = src[i] + vertexOffset
        const b = src[i + 1] + vertexOffset
        const c = src[i + 2] + vertexOffset
        const first = flip ? c : b
        const second = flip ? b : c
        out[indexOffset++] = a
        out[indexOffset++] = first
        out[indexOffset++] = second
        if (side === DoubleSide) {
          out[indexOffset++] = a
          out[indexOffset++] = second
          out[indexOffset++] = first
        }
      }
    }
    return indexOffset
  }

  private setBoxesAt(pos: Vector3): void {
    const minX = pos.x - playerHalfSide
    const maxX = pos.x + playerHalfSide
    const minZ = pos.z - playerHalfSide
    const maxZ = pos.z + playerHalfSide
    const topY = pos.y + this.boxHeight
    const climbY = pos.y + playerClimbHeight

    this.mainBox.min.set(minX, pos.y, minZ)
    this.mainBox.max.set(maxX, topY, maxZ)
    this.topBox.min.set(minX, climbY, minZ)
    this.topBox.max.set(maxX, topY, maxZ)
    this.bottomBox.min.set(minX, pos.y, minZ)
    this.bottomBox.max.set(maxX, climbY, maxZ)

    this.rays[0].origin.set(pos.x, topY, pos.z)
    this.rays[1].origin.set(minX, topY, minZ)
    this.rays[2].origin.set(minX, topY, maxZ)
    this.rays[3].origin.set(maxX, topY, maxZ)
    this.rays[4].origin.set(maxX, topY, minZ)
  }

  private raysIntersectTriangle(tri: Triangle): Vector3 | null {
    let hasIntersection = false
    for (const ray of this.rays) {
      // If intersection occurs, result is stored in tmpIntersect
      if (
        ray.intersectTriangle(tri.a, tri.b, tri.c, true, this.tmpIntersect) &&
        (!hasIntersection || this.tmpIntersect.y > this.tmpBestIntersect.y)
      ) {
        // Copy into cached "best" vector
        this.tmpBestIntersect.copy(this.tmpIntersect)
        hasIntersection = true
      }
    }
    // Critical to only return the best intersect if the intersection
    // actually happened during this call
    return hasIntersection ? this.tmpBestIntersect : null
  }
}
