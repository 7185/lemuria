import type {BufferAttribute, Material, Object3D, Texture} from 'three'
import {computed, inject, Service, signal} from '@angular/core'
import {firstValueFrom, Subject} from 'rxjs'
import {
  AxesHelper,
  Box3,
  BoxGeometry,
  BufferGeometry,
  EdgesGeometry,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  Quaternion,
  Scene,
  Vector3
} from 'three'
import {COLORS, TERRAIN_HOLE_FLAG, TERRAIN_PAGE_SIZE} from '../utils/constants'
import {X_AXIS, Y_AXIS, Z_AXIS} from '../utils/three'
import {modelName} from '../utils/utils'
import {PropActionService} from '../world/prop-action.service'
import {PropService} from '../world/prop.service'
import {InputSystemService} from './inputsystem.service'

export type PropCtl =
  | 'nop'
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'rotX'
  | 'rotnX'
  | 'rotY'
  | 'rotnY'
  | 'rotZ'
  | 'rotnZ'
  | 'copy'
  | 'delete'
  | 'rotReset'
  | 'snapGrid'
  | 'deselect'

export interface SelectedCell {
  page?: Mesh
  cellX?: number
  cellZ?: number
  height?: number
  texture?: number
  rotation?: number
  hole?: boolean
}

@Service()
export class BuildService {
  readonly scene = new Scene()
  selectedCell = signal<SelectedCell>({})
  selectedProps = signal<Group[]>([])
  selectedProp = computed<Group | null>(() =>
    this.selectedProps().length === 1 ? this.selectedProps()[0] : null
  )
  buildMode = computed(
    () => this.selectedProps().length > 0 || this.selectedCell().page != null
  )
  propControl = new Subject<PropCtl>()
  cellControl = new Subject<{action: PropCtl; cameraDirection: Vector3}>()
  propsMoved = new Subject<Group[]>()
  propChanged = new Subject<{oldProp?: Group; newProp: Group}>()
  private axesHelper: AxesHelper | null = null
  private cellSelection: Group | null = null
  private propSelection: Group | null = null
  private propSelectionBoxes = new Map<Group, LineSegments>()
  private groupPivot = new Vector3()
  private readonly boxMaterial = new LineBasicMaterial({
    color: COLORS.yellow,
    depthTest: false
  })
  private readonly tmpVec = new Vector3()
  private readonly tmpBox = new Box3()
  private readonly tmpQuat = new Quaternion()
  private readonly inputSysSvc = inject(InputSystemService)
  private readonly propActionSvc = inject(PropActionService)
  private readonly propSvc = inject(PropService)

  selectProp(prop: Group, multi = false) {
    this.deselectCell()
    if (multi && this.selectedProps().includes(prop)) {
      this.deselectProp(prop)
      return
    }
    if (!multi) {
      this.deselectProp()
    }
    if (this.propSelection == null) {
      this.propSelection = new Group()
      this.axesHelper = new AxesHelper(5)
      ;(this.axesHelper.material as Material).depthTest = false
      this.propSelection.add(this.axesHelper)
      this.scene.add(this.propSelection)
    }
    this.addPropSelectionBox(prop)
    this.selectedProps.set([...this.selectedProps(), prop])
    this.recomputeGroupPivot()
    this.updatePropSelectionBox()
  }

  deselectProp(target?: Group) {
    const current = this.selectedProps()
    if (current.length === 0 || (target != null && !current.includes(target))) {
      return
    }
    const toDeselect = target != null ? [target] : current
    const remaining = target != null ? current.filter((p) => p !== target) : []

    for (const prop of toDeselect) {
      this.removePropSelectionBox(prop)
    }
    if (remaining.length === 0) {
      this.axesHelper?.dispose()
      this.propSelection?.parent?.remove(this.propSelection)
      this.axesHelper = null
      this.propSelection = null
    }
    this.selectedProps.set(remaining)
    if (remaining.length > 0) {
      this.recomputeGroupPivot()
      this.updatePropSelectionBox()
    }
    this.finalizeDeselectedProps(toDeselect)
  }

  getEditStep(): number {
    if (!this.inputSysSvc.controls['clip']) {
      return 0.5
    }
    return this.inputSysSvc.controls['run'] ? 0.01 : 0.05
  }

  getCardinalDirection(cameraDirection: Vector3): [number, number] {
    if (Math.abs(cameraDirection.x) >= Math.abs(cameraDirection.z)) {
      return [Math.sign(cameraDirection.x), 0]
    }
    return [0, Math.sign(cameraDirection.z)]
  }

  moveProp(action: PropCtl, cameraDirection: Vector3) {
    if (action === 'deselect') {
      this.deselectProp()
      return
    }
    const props = this.selectedProps()
    if (props.length === 0) {
      return
    }
    const moveStep = this.getEditStep()
    const rotStep =
      moveStep === 0.01
        ? Math.PI / 180
        : moveStep === 0.05
          ? Math.PI / 120
          : Math.PI / 12

    const [vx, vz] = this.getCardinalDirection(cameraDirection)

    const translations: Partial<Record<PropCtl, [number, number, number]>> = {
      up: [0, moveStep, 0],
      down: [0, -moveStep, 0],
      forward: [vx * moveStep, 0, vz * moveStep],
      backward: [-vx * moveStep, 0, -vz * moveStep],
      left: [vz * moveStep, 0, -vx * moveStep],
      right: [-vz * moveStep, 0, vx * moveStep]
    }
    const rotations: Partial<Record<PropCtl, [Vector3, number]>> = {
      rotY: [Y_AXIS, rotStep],
      rotnY: [Y_AXIS, -rotStep],
      rotX: [X_AXIS, rotStep],
      rotnX: [X_AXIS, -rotStep],
      rotZ: [Z_AXIS, rotStep],
      rotnZ: [Z_AXIS, -rotStep]
    }

    if (action in translations) {
      this.translateProps(props, ...translations[action]!)
    } else if (action in rotations) {
      this.rotateProps(props, ...rotations[action]!)
    } else if (action === 'snapGrid') {
      const ref = props.length === 1 ? props[0].position : this.groupPivot
      this.translateProps(
        props,
        Math.round(ref.x * 2) / 2 - ref.x,
        Math.round(ref.y * 2) / 2 - ref.y,
        Math.round(ref.z * 2) / 2 - ref.z
      )
    } else if (action === 'rotReset') {
      for (const prop of props) {
        if (this.isRotatable(prop)) {
          prop.rotation.set(0, 0, 0)
        }
      }
      this.recomputeGroupPivot()
    } else if (action === 'copy') {
      this.copyProps(props, vx * moveStep, vz * moveStep)
    } else {
      return
    }

    for (const prop of this.selectedProps()) {
      if (prop.parent?.parent != null) {
        prop.userData.posOrig = prop.position
          .clone()
          .add(prop.parent.parent.position)
      }
      if (this.isRotatable(prop)) {
        prop.userData.rotOrig = prop.rotation.clone()
      }
    }
    this.propsMoved.next(this.selectedProps())
    this.updatePropSelectionBox()
  }

  updatePropSelectionBox(): void {
    const props = this.selectedProps()
    if (
      props.length === 0 ||
      this.propSelection == null ||
      this.axesHelper == null
    ) {
      return
    }
    for (const prop of props) {
      prop.updateMatrix()
      const box = this.propSelectionBoxes.get(prop)
      if (box == null) {
        continue
      }
      this.getPropWorldCenter(prop, box.position)
      box.quaternion.copy(prop.quaternion)
      box.updateMatrix()
    }
    if (props.length === 1) {
      const prop = props[0]
      const {x: cx, z: cz} = prop.parent.userData.world.chunk
      this.axesHelper.position.set(
        cx + prop.position.x,
        prop.position.y,
        cz + prop.position.z
      )
      this.axesHelper.quaternion.copy(prop.quaternion)
    } else {
      this.axesHelper.position.copy(this.groupPivot)
      this.axesHelper.quaternion.identity()
    }
    this.axesHelper.updateMatrix()
  }

  selectCell(terrainPage: Object3D, faceIndex: number) {
    /**
     * Face indices for a 2x2 page:
     * +--+--+
     * |7/|5/|
     * |/6|/4|  ^
     * +--+--+  N
     * |3/|1/|
     * |/2|/0|
     * +--+--+
     *
     * Face vertices for a cell:
     * nwY---seY
     *  |   / |   ^
     *  | /   |   N
     * seZ---seX
     */
    const mesh = terrainPage as Mesh
    const index = mesh.geometry.getIndex()

    if (index == null) {
      return
    }

    const seVertex = index.getX((faceIndex & ~1) * 3)
    const stride = TERRAIN_PAGE_SIZE + 1
    const cellX = seVertex % stride
    const cellZ = Math.floor(seVertex / stride)
    this.selectCellAt(mesh, cellX, cellZ)
  }

  selectCellAt(terrainPage: Mesh, cellX: number, cellZ: number) {
    this.deselectProp()
    if (this.cellSelection != null) {
      this.clearCellSelection()
    }

    this.cellSelection = new Group()

    const {cellSE, cellNE, cellNW, cellSW} = this.getCellCorners(
      terrainPage,
      cellX,
      cellZ
    )

    const square = new Line(
      new BufferGeometry().setFromPoints([
        new Vector3(-0.5, 0, -0.5).add(cellSE),
        new Vector3(-0.5, 0, 0.5).add(cellSE),
        new Vector3(0.5, 0, 0.5).add(cellSE),
        new Vector3(0.5, 0, -0.5).add(cellSE),
        new Vector3(-0.5, 0, -0.5).add(cellSE)
      ]),
      new LineBasicMaterial({color: COLORS.yellow, depthTest: false})
    )

    const cell = new Line(
      new BufferGeometry().setFromPoints([
        cellSE,
        cellNE,
        cellNW,
        cellSW,
        cellSE
      ]),
      new LineBasicMaterial({color: COLORS.red, depthTest: false})
    )
    this.cellSelection.add(cell, square)
    this.scene.add(this.cellSelection)

    const stride = TERRAIN_PAGE_SIZE + 1
    const position = terrainPage.geometry.getAttribute(
      'position'
    ) as BufferAttribute
    const height = Math.round(position.getY(cellZ * stride + cellX) * 100) / 100
    const textures = terrainPage.userData.textures as Uint16Array | undefined
    const raw = textures ? textures[cellZ * TERRAIN_PAGE_SIZE + cellX] : 0
    const hole = (raw & TERRAIN_HOLE_FLAG) !== 0
    const texture = raw & 63
    const rotation = (raw >> 6) & 3

    this.selectedCell.set({
      page: terrainPage,
      cellX,
      cellZ,
      height,
      texture,
      rotation,
      hole
    })
  }

  refreshCellSelection() {
    const {page, cellX, cellZ} = this.selectedCell()
    if (
      page == null ||
      cellX == null ||
      cellZ == null ||
      this.cellSelection == null
    ) {
      return
    }
    const {cellSE, cellNE, cellNW, cellSW} = this.getCellCorners(
      page,
      cellX,
      cellZ
    )
    const [cell, square] = this.cellSelection.children as Line[]
    const cellPos = cell.geometry.getAttribute('position') as BufferAttribute
    cellPos.setXYZ(0, cellSE.x, cellSE.y, cellSE.z)
    cellPos.setXYZ(1, cellNE.x, cellNE.y, cellNE.z)
    cellPos.setXYZ(2, cellNW.x, cellNW.y, cellNW.z)
    cellPos.setXYZ(3, cellSW.x, cellSW.y, cellSW.z)
    cellPos.setXYZ(4, cellSE.x, cellSE.y, cellSE.z)
    cellPos.needsUpdate = true

    const squarePos = square.geometry.getAttribute(
      'position'
    ) as BufferAttribute
    squarePos.setXYZ(0, cellSE.x - 0.5, cellSE.y, cellSE.z - 0.5)
    squarePos.setXYZ(1, cellSE.x - 0.5, cellSE.y, cellSE.z + 0.5)
    squarePos.setXYZ(2, cellSE.x + 0.5, cellSE.y, cellSE.z + 0.5)
    squarePos.setXYZ(3, cellSE.x + 0.5, cellSE.y, cellSE.z - 0.5)
    squarePos.setXYZ(4, cellSE.x - 0.5, cellSE.y, cellSE.z - 0.5)
    squarePos.needsUpdate = true
  }

  deselectCell() {
    if (this.cellSelection == null) {
      return
    }
    this.clearCellSelection()
    this.selectedCell.set({})
  }

  private isRotatable(prop: Group): boolean {
    return prop.userData.rwx?.axisAlignment === 'none'
  }

  private translateProps(props: Group[], dx: number, dy: number, dz: number) {
    for (const prop of props) {
      prop.position.x += dx
      prop.position.y += dy
      prop.position.z += dz
    }
    this.groupPivot.x += dx
    this.groupPivot.y += dy
    this.groupPivot.z += dz
  }

  private rotateProps(props: Group[], axis: Vector3, angle: number) {
    if (props.length === 1) {
      if (this.isRotatable(props[0])) {
        props[0].rotateOnAxis(axis, angle)
      }
      return
    }
    this.tmpQuat.setFromAxisAngle(axis, angle)
    for (const prop of props) {
      const {x: cx, z: cz} = prop.parent.userData.world.chunk
      this.tmpVec
        .set(cx + prop.position.x, prop.position.y, cz + prop.position.z)
        .sub(this.groupPivot)
        .applyQuaternion(this.tmpQuat)
        .add(this.groupPivot)
      prop.position.set(this.tmpVec.x - cx, this.tmpVec.y, this.tmpVec.z - cz)
      if (this.isRotatable(prop)) {
        prop.quaternion.premultiply(this.tmpQuat)
      }
    }
  }

  private cloneProp(orig: Group): Group {
    const savedUserData = orig.userData
    const corona = savedUserData.coronaObj as Object3D | undefined
    const savedOrigMaterials = new Map<Object3D, unknown>()
    orig.traverse((child: Object3D) => {
      if (child !== orig && child.userData.origMaterial != null) {
        savedOrigMaterials.set(child, child.userData.origMaterial)
        delete child.userData.origMaterial
      }
    })
    orig.userData = {}
    corona?.removeFromParent()
    try {
      const clone = orig.clone()
      clone.userData = {
        id: savedUserData.id,
        date: savedUserData.date,
        desc: savedUserData.desc,
        act: savedUserData.act,
        box: savedUserData.box ? {...savedUserData.box} : undefined,
        boxCenter: savedUserData.boxCenter
          ? {...savedUserData.boxCenter}
          : undefined,
        rwx: savedUserData.rwx ? {...savedUserData.rwx} : undefined,
        taggedMaterials: savedUserData.taggedMaterials
          ? structuredClone(savedUserData.taggedMaterials)
          : undefined,
        isError: savedUserData.isError,
        posOrig: savedUserData.posOrig?.clone(),
        rotOrig: savedUserData.rotOrig?.clone()
      }
      clone.traverse((child: Object3D) => {
        if (child instanceof Mesh || child instanceof LineSegments) {
          child.material = Array.isArray(child.material)
            ? child.material.map((m) => this.cloneOwnedMaterial(m))
            : this.cloneOwnedMaterial(child.material)
        }
      })
      return clone
    } finally {
      orig.userData = savedUserData
      for (const [child, mat] of savedOrigMaterials) {
        child.userData.origMaterial = mat
      }
      if (corona != null) {
        orig.add(corona)
      }
    }
  }

  private cloneOwnedMaterial<T extends Material>(material: T): T {
    if (material?.userData?.owned !== true) {
      return material
    }
    const cloned = material.clone()
    cloned.userData = {...material.userData}
    const m = cloned as T & {map?: Texture | null}
    if (m.map != null) {
      m.map = m.map.clone()
      m.map.needsUpdate = true
    }
    return cloned
  }

  private copyProps(props: Group[], dx: number, dz: number) {
    const clones = props.map((orig) => {
      const clone = this.cloneProp(orig)
      this.propChanged.next({newProp: clone})
      orig.parent.add(clone)
      this.removePropSelectionBox(orig)
      this.addPropSelectionBox(clone)
      return clone
    })
    this.translateProps(clones, dx, 0, dz)
    this.selectedProps.set(clones)
    this.finalizeDeselectedProps(props)
  }

  private addPropSelectionBox(prop: Group) {
    const {x, y, z} = prop.userData.box
    const geometry = new BoxGeometry(x, y, z)
    const box = new LineSegments(new EdgesGeometry(geometry), this.boxMaterial)
    geometry.dispose()
    this.propSelectionBoxes.set(prop, box)
    this.propSelection?.add(box)
  }

  private removePropSelectionBox(prop: Group) {
    const box = this.propSelectionBoxes.get(prop)
    if (box == null) {
      return
    }
    box.geometry.dispose()
    this.propSelection?.remove(box)
    this.propSelectionBoxes.delete(prop)
  }

  private getPropWorldCenter(prop: Group, out: Vector3): Vector3 {
    const {x: cx, z: cz} = prop.parent.userData.world.chunk
    const {x, y, z} = prop.userData.boxCenter
    out.set(x, y, z).applyQuaternion(prop.quaternion)
    out.x += cx + prop.position.x
    out.y += prop.position.y
    out.z += cz + prop.position.z
    return out
  }

  private recomputeGroupPivot() {
    this.tmpBox.makeEmpty()
    for (const prop of this.selectedProps()) {
      this.tmpBox.expandByPoint(this.getPropWorldCenter(prop, this.tmpVec))
    }
    if (!this.tmpBox.isEmpty()) {
      this.tmpBox.getCenter(this.groupPivot)
    }
  }

  private async replaceProp(
    prop: Group,
    trimmedName: string
  ): Promise<Group | null> {
    const nextName = modelName(trimmedName)
    const newProp = await firstValueFrom(this.propSvc.loadModel(nextName))
    if (prop.parent == null) {
      return null
    }
    const intrinsicRot = prop.userData.rotOrig ?? prop.rotation
    newProp.name = nextName
    newProp.position.copy(prop.position)
    newProp.rotation.copy(intrinsicRot)
    Object.assign(newProp.userData, {
      id: prop.userData.id,
      date: prop.userData.date,
      desc: prop.userData.desc,
      act: prop.userData.act,
      posOrig: prop.userData.posOrig?.clone() ?? prop.position.clone(),
      rotOrig: intrinsicRot.clone()
    })
    newProp.updateMatrix()

    const chunk = prop.parent
    chunk.remove(prop)
    chunk.add(newProp)
    this.propActionSvc.disposeProp(prop)
    this.propChanged.next({oldProp: prop, newProp})
    return newProp
  }

  private finalizeDeselectedProps(props: Group[]) {
    const chunks = new Set<Object3D>()
    const tasks = props.map(async (prop) => {
      if (prop.parent == null) {
        return
      }
      chunks.add(prop.parent)
      const rawName = (prop.userData.nextName as string | undefined)?.trim()
      delete prop.userData.nextName
      const target =
        rawName && modelName(rawName) !== prop.name
          ? await this.replaceProp(prop, rawName)
          : prop
      if (target == null) {
        return
      }
      if (target.userData.isError !== true) {
        await this.propActionSvc.parseActions(target)
        if (target.parent == null) {
          return
        }
      }
      this.propActionSvc.showProp(target)
      this.propActionSvc.propUpdated.next(target)
    })
    Promise.all(tasks).then(() => {
      for (const chunk of chunks) {
        chunk.userData.bvhUpdate?.next()
      }
    })
  }

  private clearCellSelection() {
    if (this.cellSelection == null) {
      return
    }
    for (const line of this.cellSelection.children as Line[]) {
      line.geometry.dispose()
      ;(line.material as Material).dispose()
    }
    this.cellSelection.parent?.remove(this.cellSelection)
    this.cellSelection = null
  }

  private getCellCorners(terrainPage: Mesh, cellX: number, cellZ: number) {
    const position = terrainPage.geometry.getAttribute(
      'position'
    ) as BufferAttribute
    const localPos = terrainPage.getWorldPosition(new Vector3())
    const stride = TERRAIN_PAGE_SIZE + 1
    const a = cellZ * stride + cellX
    const b = a + stride
    const c = b + 1
    const d = a + 1

    const cellSE = new Vector3().fromBufferAttribute(position, a).add(localPos)
    const cellNE = new Vector3().fromBufferAttribute(position, b).add(localPos)
    const cellNW = new Vector3().fromBufferAttribute(position, c).add(localPos)
    const cellSW = new Vector3().fromBufferAttribute(position, d).add(localPos)
    return {cellSE, cellNE, cellNW, cellSW}
  }
}
