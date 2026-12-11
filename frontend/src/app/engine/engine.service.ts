import type {ElementRef} from '@angular/core'
import type {LOD, Sprite, Vector3Like} from 'three'
import {effect, inject, Service, signal} from '@angular/core'
import {toObservable} from '@angular/core/rxjs-interop'
import {fromEvent, Subscription, timer} from 'rxjs'
import {
  Box3,
  BufferGeometry,
  Cache,
  Euler,
  Group,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Spherical,
  SRGBColorSpace,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer
} from 'three'
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree
} from 'three-mesh-bvh'
import type {PropCtl} from '../world/prop.service'
import type {PressedKey} from './inputsystem.service'
import {environment} from '../../environments/environment'
import {PropAnimationService} from '../animation/prop-animation.service'
import {DEG} from '../utils/constants'
import {
  disposeGroupGeometries,
  disposeGroupMaterials,
  ZERO_VEC
} from '../utils/three'
import {radNormalized} from '../utils/utils'
import {LightingService} from '../world/lighting.service'
import {PropActionService} from '../world/prop-action.service'
import {PropService} from '../world/prop.service'
import {SkyService} from '../world/sky.service'
import {AudioService} from './audio.service'
import {BuildService} from './build.service'
import {InputSystemService} from './inputsystem.service'
import {Player} from './player'
import {RemoteUsers} from './remote-users'

// Faster raycasting using BVH
BufferGeometry.prototype.computeBoundsTree = computeBoundsTree
BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree
Mesh.prototype.raycast = acceleratedRaycast

// Don't update matrix for props that are out of visibility range to speed up
// the render loop
const _updateMatrixWorld = Object3D.prototype.updateMatrixWorld
Object3D.prototype.updateMatrixWorld = function (force?: boolean) {
  if (this.name.endsWith('.rwx') && !this.parent?.visible) {
    return
  }
  _updateMatrixWorld.call(this, force)
}

// This defines which chunks (offset from the current chunk we sit in) we will
// query for collisions for each player movement step
const nearestChunkPattern = [
  {x: -1, z: -1},
  {x: -1, z: 0},
  {x: -1, z: 1},
  {x: 0, z: -1},
  {x: 0, z: 0},
  {x: 0, z: 1},
  {x: 1, z: -1},
  {x: 1, z: 0},
  {x: 1, z: 1}
]

@Service()
export class EngineService {
  compassSignal = signal({pos: {x: 0, y: 0, z: 0}, theta: 0})
  fps = signal(0)
  maxFps = signal(60)
  playerPosition = signal({x: 0, y: 0, z: 0})

  private readonly inputSysSvc = inject(InputSystemService)
  private readonly audioSvc = inject(AudioService)
  private readonly propSvc = inject(PropService)
  private readonly buildSvc = inject(BuildService)
  private readonly propAnimSvc = inject(PropAnimationService)
  private readonly propActionSvc = inject(PropActionService)
  private readonly skySvc = inject(SkyService)
  private readonly lightingSvc = inject(LightingService)

  private terrain: Group
  private water: Group
  private chunkLODMap = new Map<string, LOD>()
  private nearestChunks: LOD[] = []
  private compass = new Spherical()
  private canvas: HTMLCanvasElement
  private renderer: WebGLRenderer
  private timer: Timer
  private camera: PerspectiveCamera
  private thirdCamera: PerspectiveCamera
  private thirdFrontCamera: PerspectiveCamera
  private activeCamera: PerspectiveCamera
  private cameras: PerspectiveCamera[]
  private lodCamera: PerspectiveCamera
  private scene: Scene
  private hoveredObject: Group
  private player = new Player()
  private remoteUsers = new RemoteUsers()

  private frameId: number = null
  private subscriptions = new Subscription()
  private coronaFrameCount = 0
  private deltaFps = 0
  private deltaSinceLastFrame = 0
  private animationElapsed = 0

  private mouse = new Vector2()
  private raycaster = new Raycaster()
  private cameraDirection = new Vector3()
  private cameraPosition = new Vector3()

  private worldNode = new Group()
  private objectsNode = new Group()
  private sprites = new Set<Group>()
  private coronaObjects = new Set<Group>()
  private animatedObjects = new Set<Group>()
  private litObjects = new Set<Group>()
  private sonicObjects = new Set<Group>()
  private bumpObjects = new Set<Group>()
  private bumpedObjects = new Set<Group>()

  private mouseIdle = 0
  private pointerDirty = true
  private lastPointedProp: Group | null = null
  private labelDesc: HTMLDivElement | undefined

  private chunkTile: [number, number] = [0, 0]

  private keyControlMap = new Map<PressedKey, PropCtl>([
    ['moveFwd', 'forward'],
    ['turnRgt', 'right'],
    ['moveRgt', 'right'],
    ['moveBck', 'backward'],
    ['turnLft', 'left'],
    ['moveLft', 'left'],
    ['lookUp', 'rotY'],
    ['lookDwn', 'rotnY'],
    ['moveUp', 'up'],
    ['moveDwn', 'down'],
    // ['divide', 'rotX'],
    // ['multiply', 'rotnX'],
    // ['home', 'rotZ'],
    // ['end', 'rotnZ'],
    ['esc', 'deselect'],
    ['cpy', 'copy'],
    ['del', 'delete']
  ])

  private spriteRotation = new Euler(0, 0, 0, 'YXZ')
  private spriteRotationXYZ = new Euler(0, 0, 0, 'YXZ')

  private tmpPosCache = new Vector3()
  private tmpRotCache = new Vector3()
  private tmpPositionTuple: [Vector3, Vector3] = [ZERO_VEC, ZERO_VEC]
  private tmpObjPos = new Vector3()
  private tmpSpritePos = new Vector3()
  private tmpCamToSprite = new Vector3()
  private tmpPlayerBumpBox = new Box3()
  private tmpPropBumpBox = new Box3()

  constructor() {
    this.raycaster.firstHitOnly = true
    this.raycaster.params.Line.threshold = 0.05
    effect(() => {
      const enabled = this.player.inWater()
      this.lightingSvc.waterFog.update((f) => ({...f, enabled}))
    })
    toObservable(this.buildSvc.buildMode).subscribe((enabled) =>
      this.setBuildMode(enabled)
    )
    this.buildSvc.propChanged.subscribe(({oldProp, newProp}) => {
      if (oldProp != null) {
        this.handleHiddenProp(oldProp)
      }
      newProp.userData.onUpdate = () => this.handleShownProp(newProp)
      this.pointerDirty = true
    })
  }

  cancel(): void {
    if (this.frameId != null) {
      cancelAnimationFrame(this.frameId)
      this.frameId = null
    }
    this.subscriptions.unsubscribe()
    this.subscriptions = new Subscription()
    this.timer?.disconnect()
    this.renderer?.dispose()
    this.renderer?.forceContextLoss()
    this.renderer = null
    this.canvas = null
  }

  createScene(
    canvas: ElementRef<HTMLCanvasElement>,
    labelZone: ElementRef<HTMLDivElement>,
    labelDesc: ElementRef<HTMLDivElement>
  ): void {
    this.canvas = canvas.nativeElement
    this.labelDesc = labelDesc.nativeElement
    this.labelDesc.innerHTML = ''

    Cache.enabled = true
    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      alpha: false, // transparent background
      antialias: true, // smooth edges
      stencil: false
    })
    this.renderer.setPixelRatio(globalThis.devicePixelRatio)
    this.renderer.setSize(globalThis.innerWidth, globalThis.innerHeight)
    this.renderer.shadowMap.enabled = false
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.autoClear = false
    this.renderer.info.autoReset = false
    if (!environment.debug) {
      this.renderer.debug.checkShaderErrors = false
    }
    this.remoteUsers.initLabels(labelZone.nativeElement)

    this.scene = new Scene()

    this.worldNode.add(this.player.entity)

    this.camera = new PerspectiveCamera(
      50,
      globalThis.innerWidth / globalThis.innerHeight,
      0.1,
      1000
    )
    this.camera.rotation.order = 'YXZ'
    this.camera.position.setY(0)
    this.lodCamera = this.camera.clone()
    this.scene.add(this.lodCamera)
    this.player.entity.add(this.camera)

    this.thirdCamera = new PerspectiveCamera(
      50,
      globalThis.innerWidth / globalThis.innerHeight,
      0.1,
      1000
    )
    this.thirdCamera.rotation.order = 'YXZ'
    this.thirdCamera.position.setZ(6)
    this.thirdCamera.position.setY(0.2)
    this.camera.add(this.thirdCamera)

    this.thirdFrontCamera = new PerspectiveCamera(
      50,
      globalThis.innerWidth / globalThis.innerHeight,
      0.1,
      1000
    )
    this.thirdFrontCamera.rotation.order = 'YXZ'
    this.thirdFrontCamera.position.setZ(-6)
    this.thirdFrontCamera.position.setY(0.2)
    this.thirdFrontCamera.rotation.y = Math.PI
    this.camera.add(this.thirdFrontCamera)

    this.audioSvc.addListener(this.camera)

    this.cameras = [this.camera, this.thirdCamera, this.thirdFrontCamera]
    this.activeCamera = this.camera

    this.worldNode.add(this.skySvc.group, this.lightingSvc.group)

    this.scene.fog = this.lightingSvc.fog

    this.scene.add(this.worldNode, this.remoteUsers.node, this.objectsNode)
  }

  clearObjects() {
    this.buildSvc.deselectCell()
    this.buildSvc.deselectProp()
    this.bumpObjects.clear()
    this.bumpedObjects.clear()
    this.lastPointedProp = null
    this.pointerDirty = true
    // Children is a dynamic iterable, we need a copy to get all of them
    for (const chunk of [...this.objectsNode.children]) {
      this.removeObject(chunk as Group)
      ;((chunk as LOD).levels[0]?.object as Group)?.clear()
    }
    this.chunkLODMap.clear()
    this.sprites.clear()
    this.coronaObjects.clear()
    this.animatedObjects.clear()
    // Turn off the lights
    this.litObjects.clear()
    this.lightingSvc.updatePointLights(this.player.position, this.litObjects)
    this.sonicObjects.clear()
    this.updateSound()
  }

  clearScene() {
    this.clearObjects()
    this.remoteUsers.clear()
    this.player.avatar.clear()
    delete this.player.avatar.userData.animationPlayer
    this.camera?.removeFromParent()
    this.skySvc.group.removeFromParent()
    this.lightingSvc.group.removeFromParent()
    this.player.entity.removeFromParent()
    this.player.setPos({x: 0, y: 0, z: 0}, 0)

    for (const child of [...this.worldNode.children]) {
      disposeGroupGeometries(child as Group)
      disposeGroupMaterials(child as Group)
      this.worldNode.remove(child)
    }
    this.terrain = null
    this.water = null
    this.scene?.clear()
  }

  updateBoundingBox(height?: number) {
    const boxHeight =
      height ??
      (this.player.avatar.userData.height as number | undefined) ??
      1.7
    this.player.resetCollider(boxHeight)

    if (!environment.debug) {
      return
    }

    for (const prop of this.worldNode.children.filter(
      (i) => i.name === 'boundingBox'
    )) {
      disposeGroupMaterials(prop as Group)
      this.worldNode.remove(prop)
    }
    this.player.collider.createBoundingBox(boxHeight, this.player.position)
    this.worldNode.add(this.player.collider.colliderBox)
  }

  get position(): [Vector3, Vector3] {
    if (this.player) {
      this.tmpPosCache.copy(this.player.position)
      this.tmpRotCache.setFromEuler(this.player.rotation)
      this.tmpPositionTuple[0] = this.tmpPosCache
      this.tmpPositionTuple[1] = this.tmpRotCache
    } else {
      this.tmpPositionTuple[0] = ZERO_VEC
      this.tmpPositionTuple[1] = ZERO_VEC
    }
    return this.tmpPositionTuple
  }

  get gravity(): number {
    return this.player.gravity
  }

  set gravity(value: number) {
    this.player.gravity = Number.isFinite(value) ? value : 1
  }

  get yaw(): number {
    return Math.round(this.compass.theta / DEG)
  }

  get viewDirection(): {x: number; z: number} {
    const len = Math.hypot(this.cameraDirection.x, this.cameraDirection.z)
    if (len > 1e-3) {
      return {x: this.cameraDirection.x / len, z: this.cameraDirection.z / len}
    }
    return {x: 0, z: -1}
  }

  set gesture(gesture: string) {
    this.player.gesture = gesture
  }

  get gesture(): string {
    return this.player.gesture
  }

  get state(): string {
    return this.player.state
  }

  set currentChunk(tile: [number, number]) {
    this.chunkTile = tile
  }

  get currentChunk(): [number, number] {
    return this.chunkTile
  }

  get avatar(): Group {
    return this.player.avatar
  }

  setCameraOffset(offset: number) {
    this.camera.position.setY(offset)
  }

  addChunk(chunk: LOD) {
    chunk.matrixAutoUpdate = false
    this.objectsNode.add(chunk)
    chunk.updateMatrixWorld(true)
    this.updateLODs(chunk)
    this.chunkLODMap.set(
      `${chunk.userData.world.chunk.x}_${chunk.userData.world.chunk.z}`,
      chunk
    )
    this.pointerDirty = true
  }

  getChunkLOD(x: number, z: number): LOD | undefined {
    return this.chunkLODMap.get(`${x}_${z}`)
  }

  setChunksDistance(meters: number) {
    for (const chunk of this.objectsNode.children as LOD[]) {
      chunk.levels[0].distance = meters
      chunk.levels[1].distance = meters + 1
    }
    this.updateLODs()
  }

  addWorldObject(obj: Object3D) {
    this.worldNode.add(obj)
    switch (obj.name) {
      case 'terrain':
        this.terrain = obj as Group
        break
      case 'water':
        this.water = obj as Group
        break
    }
  }

  addUser(group: Group) {
    this.remoteUsers.add(group)
  }

  removeObject(group: Group) {
    this.buildSvc.deselectProp(group)
    this.handleHiddenProp(group)
    disposeGroupMaterials(group, true)

    const chunk = group.parent as Group
    chunk.remove(group)
    if (chunk.userData.bvhUpdate) {
      // Regenerate boundsTree
      chunk.userData.bvhUpdate.next()
    }
    this.pointerDirty = true
  }

  removeWorldObject(group: Group) {
    if (!group) {
      return
    }

    switch (group.name) {
      case 'terrain':
        this.terrain = null
        break
      case 'water':
        this.water = null
        break
    }
    disposeGroupMaterials(group)
    disposeGroupGeometries(group)

    group.parent?.remove(group)
  }

  removeUser(group: Group) {
    this.remoteUsers.remove(group)
  }

  users(): Group[] {
    return this.remoteUsers.list()
  }

  getMemInfo(): [{geometries: number; textures: number}, number] {
    if (this.renderer == null) {
      return [{geometries: 0, textures: 0}, 0]
    }
    return [this.renderer.info.memory, this.renderer.info.render.calls]
  }

  animate(): void {
    this.subscriptions.unsubscribe()
    this.subscriptions = new Subscription()
    this.timer?.disconnect()
    this.timer = new Timer()
    this.timer.connect(document)
    if (document.readyState === 'loading') {
      this.subscriptions.add(
        fromEvent(globalThis, 'DOMContentLoaded').subscribe(() => this.render())
      )
    } else {
      this.render()
    }
    this.subscriptions.add(
      fromEvent(globalThis, 'resize').subscribe(() => this.resize())
    )
    this.subscriptions.add(
      fromEvent(this.canvas, 'contextmenu').subscribe((e: MouseEvent) =>
        this.rightClick(e)
      )
    )
    this.subscriptions.add(
      fromEvent(this.canvas, 'mousemove').subscribe((e: MouseEvent) => {
        this.mouseIdle = 0
        this.pointerDirty = true
        this.mouse.x = (e.clientX / globalThis.innerWidth) * 2 - 1
        this.mouse.y = -(e.clientY / globalThis.innerHeight) * 2 + 1
      })
    )
    this.subscriptions.add(
      fromEvent(this.canvas, 'mousedown').subscribe((e: MouseEvent) => {
        if (e.button === 0) {
          this.leftClick(e)
        }
      })
    )
    this.subscriptions.add(
      this.inputSysSvc.keyDownEvent.subscribe((k) => {
        // reset tooltip
        this.mouseIdle = 0
        this.labelDesc.style.display = 'none'
        this.hoveredObject = null
        if (this.buildSvc.buildMode()) {
          const ctl =
            this.keyControlMap.get(this.inputSysSvc.getKey(k.code)) || 'nop'
          this.propSvc.propControl.next(ctl)
        }
      })
    )
    this.subscriptions.add(
      this.inputSysSvc.keyUpEvent.subscribe(() => {
        this.mouseIdle = 0
      })
    )
    this.subscriptions.add(
      this.propSvc.propControl.subscribe((act: PropCtl) => {
        if (!this.buildSvc.buildMode()) {
          return
        }
        if (this.buildSvc.selectedCell().page != null) {
          this.buildSvc.cellControl.next({
            action: act,
            cameraDirection: this.cameraDirection
          })
          return
        }
        if (act === 'delete') {
          // Remove selected props from scene and do nothing else
          const props = [...this.buildSvc.selectedProps()]
          this.buildSvc.deselectProp()
          for (const prop of props) {
            this.removeObject(prop)
          }
          return
        }
        // Handle prop moving and duplication
        this.buildSvc.moveProp(act, this.cameraDirection)
      })
    )
    this.subscriptions.add(
      timer(0, 100).subscribe(() => {
        this.mouseIdle++
        if (this.pointerDirty) {
          this.pointerDirty = false
          this.lastPointedProp = this.pointedProp().obj
          document.body.style.cursor =
            this.lastPointedProp?.userData?.activate != null
              ? 'pointer'
              : 'default'
        }
        const prop = this.lastPointedProp
        if (this.mouseIdle >= 10) {
          if (prop !== this.hoveredObject) {
            this.labelDesc.style.display = 'none'
            this.hoveredObject = prop
            if (prop?.userData?.desc) {
              this.labelDesc.style.display = 'block'
              this.labelDesc.innerHTML = prop.userData.desc.replace(
                // eslint-disable-next-line no-control-regex
                /[\u0000-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u00FF]/g,
                (c: string) => '&#' + `000${c.charCodeAt(0)}`.slice(-4) + ';'
              )
              this.labelDesc.style.left =
                ((this.mouse.x + 1) / 2) * globalThis.innerWidth + 'px'
              this.labelDesc.style.top =
                (-(this.mouse.y - 1) / 2) * globalThis.innerHeight + 'px'
            }
          }
          this.mouseIdle = 5
        }
      })
    )
  }

  setCamera(cameraType: number) {
    if (this.cameras != null) {
      this.activeCamera = this.cameras[cameraType]
    }
    this.player.avatar.visible = this.activeCamera !== this.camera
    this.pointerDirty = true
  }

  setPlayerPos(pos: Vector3Like | string, yaw = 0): void {
    this.player.setPos(pos, yaw)
    this.player.entity.updateMatrixWorld()
    this.activeCamera?.getWorldDirection(this.cameraDirection)
  }

  warpPlayer(pos: Vector3Like, yaw = 0): void {
    this.player.warpTo(pos, yaw)
  }

  setPlayerYaw(yaw: number) {
    this.player.setYaw(yaw)
  }

  getLODs(): LOD[] {
    return this.objectsNode.children as LOD[]
  }

  resetChunkLODMap() {
    this.chunkLODMap.clear()
  }

  getNearestChunks(): LOD[] {
    this.nearestChunks.length = 0
    for (const offset of nearestChunkPattern) {
      const lod = this.chunkLODMap.get(
        `${this.currentChunk[0] + offset.x}_${this.currentChunk[1] + offset.z}`
      )
      if (lod !== undefined) {
        this.nearestChunks.push(lod)
      }
    }
    return this.nearestChunks
  }

  private handleHiddenProp(group: Group) {
    this.sprites.delete(group)
    this.coronaObjects.delete(group)
    this.animatedObjects.delete(group)
    this.litObjects.delete(group)
    this.sonicObjects.delete(group)
    this.bumpObjects.delete(group)
    this.bumpedObjects.delete(group)
    delete group.userData.bumpBox
  }

  private handleShownProp(group: Group) {
    const axisAlignment = group.userData.rwx?.axisAlignment
    if (axisAlignment != null && axisAlignment !== 'none') {
      this.sprites.add(group)
      this.alignSprite(group, axisAlignment)
    }
    if (group.userData.corona != null) {
      this.coronaObjects.add(group)
    } else {
      this.coronaObjects.delete(group)
    }
    const isAnimated =
      group.userData.animation?.rotate != null ||
      group.userData.animation?.move != null
    const wasAnimated = this.animatedObjects.has(group)
    if (isAnimated) {
      this.animatedObjects.add(group)
    } else if (wasAnimated) {
      this.animatedObjects.delete(group)
    }
    if (group.userData.light != null) {
      this.litObjects.add(group)
    } else {
      this.litObjects.delete(group)
    }
    if (group.userData.sound != null) {
      this.sonicObjects.add(group)
    } else {
      this.sonicObjects.delete(group)
    }
    if (group.userData.bump != null) {
      this.bumpObjects.add(group)
      delete group.userData.bumpBox
    } else {
      this.bumpObjects.delete(group)
      this.bumpedObjects.delete(group)
      delete group.userData.bumpBox
    }
    if (
      (group.userData.notSolid === true || isAnimated !== wasAnimated) &&
      group.parent?.parent?.visible
    ) {
      // Regenerate boundsTree
      group.parent.userData.bvhUpdate.next()
    }
  }

  /**
   * Update LODs
   * @param newChunk Optional parameter if the chunk is new
   */
  private updateLODs(newChunk: LOD | null = null) {
    // We trick the LOD into acting like the camera is always on the ground,
    // this avoids having chunks disappearing if we get too high/far on the Y axis
    this.lodCamera.position.set(
      this.player.position.x,
      0,
      this.player.position.z
    )
    this.lodCamera.rotation.copy(this.player.rotation)
    this.lodCamera.updateMatrixWorld(true)

    for (const lod of this.objectsNode.children as LOD[]) {
      const oldLevel = lod.getCurrentLevel()
      lod.update(this.lodCamera)
      const newLevel = lod.getCurrentLevel()

      if (oldLevel === newLevel && lod != newChunk) {
        continue
      }
      if (newLevel === 0) {
        // We display a previously hidden chunk
        const chunk = lod.levels[0].object
        chunk.children.forEach((child: Object3D) => {
          child.userData.onShow(() => {
            this.handleShownProp(child as Group)
          })
          child.userData.onUpdate = () => this.handleShownProp(child as Group)
        })
        if (!lod.visible) {
          chunk.userData.bvhInit?.()
        }
      } else {
        // The chunk is being hidden
        lod.levels[0].object.children.forEach((child: Object3D) => {
          child.userData.onHide(() => {
            this.handleHiddenProp(child as Group)
          })
          child.userData.onUpdate = () => Function.prototype
        })
      }
    }
  }

  private render(): void {
    this.frameId = requestAnimationFrame(() => this.render())

    this.timer.update()
    this.deltaFps += this.timer.getDelta()

    const frameInterval = 1 / this.maxFps()
    if (this.deltaFps < frameInterval * 0.9) {
      return
    }
    if (environment.debug) {
      this.fps.set(Math.round(1 / this.deltaFps))
    }
    this.deltaSinceLastFrame = Math.min(this.deltaFps, 0.1)
    this.deltaFps %= frameInterval
    this.renderer.clear()
    this.renderer.info.reset()
    this.renderer.render(this.scene, this.activeCamera)
    this.remoteUsers.renderLabels(this.activeCamera)
    // Render build scene last
    if (this.buildSvc.buildMode()) {
      this.renderer.clearDepth()
      this.renderer.render(this.buildSvc.scene, this.activeCamera)
    }

    if (this.animationElapsed > 0.1) {
      this.propSvc.texturesNextFrame()
      this.animationElapsed = 0
    } else {
      this.animationElapsed += this.deltaSinceLastFrame
    }

    if (!this.buildSvc.buildMode()) {
      this.moveCamera()
      this.propAnimSvc.animateProps(
        this.animatedObjects,
        this.deltaSinceLastFrame
      )
      this.lightingSvc.updatePointLights(this.player.position, this.litObjects)
      this.updateSound()
    }

    this.skySvc.animateClouds(this.deltaSinceLastFrame)
    this.remoteUsers.update(this.deltaSinceLastFrame)
  }

  private resize(): void {
    const width = globalThis.innerWidth
    const height = globalThis.innerHeight

    this.camera.aspect =
      this.thirdCamera.aspect =
      this.thirdFrontCamera.aspect =
        width / height
    this.camera.updateProjectionMatrix()
    this.thirdCamera.updateProjectionMatrix()
    this.thirdFrontCamera.updateProjectionMatrix()
    this.lodCamera.updateProjectionMatrix()
    this.renderer?.setSize(width, height)
    this.remoteUsers.resizeLabels(width, height)
  }

  private pointedProp() {
    this.raycaster.setFromCamera(this.mouse, this.activeCamera)
    const targets: Object3D[] = []
    for (const lod of this.objectsNode.children as LOD[]) {
      const chunk = lod.levels[0]?.object
      if (chunk?.visible) {
        targets.push(chunk)
      }
    }
    if (this.terrain != null) {
      targets.push(this.terrain)
    }
    const intersects = this.raycaster.intersectObjects(targets, true)
    for (const i of intersects) {
      let obj = i.object
      while (
        obj.parent !== this.terrain &&
        !obj.parent!.userData.world?.chunk
      ) {
        obj = obj.parent!
      }
      if (
        obj.name.endsWith('.rwx') &&
        obj.parent!.visible &&
        (this.buildSvc.buildMode() || !obj?.userData?.notVisible)
      ) {
        return {obj: obj as Group, faceIndex: i.faceIndex}
      }
      if (obj.parent === this.terrain) {
        // Terrain page
        return {obj: obj as Group, faceIndex: i.faceIndex}
      }
    }
    return {obj: null, faceIndex: 0}
  }

  private leftClick(_: MouseEvent) {
    if (this.buildSvc.selectedCell().page != null) {
      this.buildSvc.deselectCell()
      // Left click to exit buildMode, do nothing else
      return
    }
    if (this.buildSvc.selectedProps().length > 0) {
      this.buildSvc.deselectProp()
      // Left click to exit buildMode, do nothing else
      return
    }
    const prop = this.pointedProp().obj
    const activate = prop?.userData?.activate
    if (activate == null) {
      return
    }

    if (activate.teleport != null) {
      this.propActionSvc.teleportPlayer(
        activate.teleport,
        this.player.position,
        this.yaw
      )
    } else if (activate.warp != null) {
      this.propActionSvc.teleportPlayer(
        activate.warp,
        this.player.position,
        this.yaw,
        true
      )
    }

    prop?.userData.onClick(() => {
      // Needed since the prop's state might have just changed
      this.handleShownProp(prop)
    })
  }

  private rightClick(event: MouseEvent) {
    event.preventDefault()
    const {obj, faceIndex} = this.pointedProp()
    if (obj == null) {
      return
    }
    if (obj.parent?.name === 'terrain') {
      this.buildSvc.selectCell(obj, faceIndex)
    } else {
      this.buildSvc.selectProp(obj, event.ctrlKey || event.metaKey)
    }
  }

  private checkBumps() {
    if (
      this.bumpObjects.size === 0 ||
      this.player.collider == null ||
      this.player.isWarping
    ) {
      return
    }
    if (this.inputSysSvc.controls['clip']) {
      this.bumpedObjects.clear()
      return
    }

    const halfSide = environment.world.collider.boxSide / 2 + 0.05
    const pos = this.player.position
    const bumpPos = this.player.bumpPosition
    this.tmpPlayerBumpBox.min.set(
      Math.min(pos.x, bumpPos.x) - halfSide,
      Math.min(pos.y, bumpPos.y) - 0.05,
      Math.min(pos.z, bumpPos.z) - halfSide
    )
    this.tmpPlayerBumpBox.max.set(
      Math.max(pos.x, bumpPos.x) + halfSide,
      Math.max(pos.y, bumpPos.y) + this.player.collider.boxHeight,
      Math.max(pos.z, bumpPos.z) + halfSide
    )

    for (const prop of this.bumpObjects) {
      if (prop.parent == null || !prop.parent.visible) {
        this.bumpedObjects.delete(prop)
        continue
      }
      let propBox = prop.userData.bumpBox as Box3 | undefined
      const isMoving = prop.userData.animation?.move != null
      if (propBox == null || isMoving) {
        this.tmpPropBumpBox.setFromObject(prop)
        if (!isMoving) {
          propBox = this.tmpPropBumpBox.clone()
          prop.userData.bumpBox = propBox
        } else {
          propBox = this.tmpPropBumpBox
        }
      }
      if (
        this.tmpPlayerBumpBox.intersectsBox(propBox) &&
        this.player.collider.intersectsProp(
          this.tmpPlayerBumpBox,
          this.player.moveDelta,
          prop
        )
      ) {
        if (!this.bumpedObjects.has(prop)) {
          this.bumpedObjects.add(prop)
          this.triggerBump(prop)
          if (
            prop.userData.bump?.teleport != null ||
            prop.userData.bump?.warp != null
          ) {
            break
          }
        }
      } else {
        this.bumpedObjects.delete(prop)
      }
    }
  }

  private triggerBump(prop: Group) {
    const bump = prop.userData.bump
    if (bump == null) {
      return
    }
    if (bump.teleport != null) {
      this.propActionSvc.teleportPlayer(
        bump.teleport,
        this.player.position,
        this.yaw
      )
    } else if (bump.warp != null) {
      this.propActionSvc.teleportPlayer(
        bump.warp,
        this.player.position,
        this.yaw,
        true
      )
    }
    prop.userData.onBump(() => {
      // Needed since the prop's state might have just changed
      this.handleShownProp(prop)
    })
  }

  private updateSound() {
    if (this.sonicObjects.size === 0) {
      if (this.audioSvc.bgUrl) {
        this.audioSvc.stopSound()
      }
      return
    }
    let closestObj: Group | null = null
    let minDist = Infinity
    for (const obj of this.sonicObjects) {
      if (!obj.parent!.visible) {
        continue
      }
      this.tmpObjPos.copy(obj.position).add(obj.parent!.parent!.position)
      const dist = this.player.position.distanceToSquared(this.tmpObjPos)
      if (dist < minDist) {
        minDist = dist
        closestObj = obj
      }
    }
    if (closestObj != null) {
      this.propActionSvc.makeSound(
        closestObj,
        closestObj.userData.sound,
        Math.max(0, 1 - Math.sqrt(minDist) / 200)
      )
    } else if (this.audioSvc.bgUrl) {
      this.audioSvc.stopSound()
    }
  }

  private moveCamera() {
    this.activeCamera.getWorldDirection(this.cameraDirection)
    const reverse = this.activeCamera === this.thirdFrontCamera ? -1 : 1
    this.player.updatePosition(
      this.deltaSinceLastFrame,
      this.cameraDirection,
      reverse,
      this.getNearestChunks(),
      this.terrain
    )
    this.checkBumps()
    if (
      Math.abs(this.playerPosition().x - this.player.position.x) > 1e-3 ||
      Math.abs(this.playerPosition().y - this.player.position.y) > 1e-3 ||
      Math.abs(this.playerPosition().z - this.player.position.z) > 1e-3
    ) {
      this.playerPosition.set({
        x: this.player.position.x,
        y: this.player.position.y,
        z: this.player.position.z
      })
      this.pointerDirty = true
      this.updateLODs()
    }
    this.rotateSprites()
    this.activeCamera.getWorldPosition(this.cameraPosition)
    this.player.inWater.set(this.water?.position.y >= this.cameraPosition.y)

    this.skySvc.group.position.copy(this.player.position)
    this.lightingSvc.updateDirLight(this.player.position)

    if (++this.coronaFrameCount % 3 === 0 && this.coronaObjects.size > 0) {
      // Skip some frames because this causes heavy
      // raycasting just to check corona visibility
      this.updateCoronas()
    }

    // compass
    this.compass.setFromVector3(this.cameraDirection)
    const cx = Math.round(this.player.position.x * 100) / 100
    const cy = Math.round(this.player.position.y * 100) / 100
    const cz = Math.round(this.player.position.z * 100) / 100
    const theta = this.yaw
    const prev = this.compassSignal()
    if (
      cx !== prev.pos.x ||
      cy !== prev.pos.y ||
      cz !== prev.pos.z ||
      theta !== prev.theta
    ) {
      this.compassSignal.set({pos: {x: cx, y: cy, z: cz}, theta})
    }
  }

  private alignSprite(prop: Group, axisAlignment: string) {
    if (axisAlignment === 'xyz') {
      prop.rotation.copy(this.spriteRotationXYZ)
    } else {
      prop.rotation.copy(this.spriteRotation)
    }
    prop.updateMatrix()
  }

  private rotateSprites() {
    const isFrontCam = this.activeCamera === this.thirdFrontCamera
    const targetY = isFrontCam
      ? radNormalized(this.player.rotation.y + Math.PI)
      : this.player.rotation.y
    const targetX = isFrontCam
      ? -this.player.rotation.x
      : this.player.rotation.x

    if (
      this.spriteRotation.y === targetY &&
      this.spriteRotationXYZ.x === targetX
    ) {
      return
    }

    this.spriteRotation.y = targetY
    this.spriteRotationXYZ.set(targetX, targetY, 0)
    this.pointerDirty = true

    for (const prop of this.sprites) {
      this.alignSprite(prop, prop.userData.rwx.axisAlignment)
    }
  }

  private updateCoronas() {
    const targets: Object3D[] = []
    for (const lod of this.objectsNode.children as LOD[]) {
      const chunk = lod.levels[0]?.object
      if (chunk?.visible) {
        targets.push(chunk)
      }
    }
    targets.push(...this.remoteUsers.node.children)
    if (this.player.avatar.visible) {
      targets.push(this.player.avatar)
    }
    if (this.terrain != null) {
      targets.push(this.terrain)
    }

    this.raycaster.camera = this.activeCamera

    for (const prop of this.coronaObjects) {
      const corona = prop.userData.coronaObj as Sprite | undefined
      if (corona == null) {
        continue
      }
      corona.visible =
        prop.parent!.visible && this.isCoronaVisible(corona, targets)
    }
  }

  private isCoronaVisible(corona: Sprite, targets: Object3D[]) {
    const spritePosition = corona.getWorldPosition(this.tmpSpritePos)
    this.tmpCamToSprite.subVectors(spritePosition, this.cameraPosition)
    const distance = this.tmpCamToSprite.length()
    if (distance === 0) {
      return true
    }
    this.tmpCamToSprite.divideScalar(distance)

    // Skip raycasting if the corona is behind the camera
    if (this.tmpCamToSprite.dot(this.cameraDirection) <= 0) {
      return false
    }

    this.raycaster.set(this.cameraPosition, this.tmpCamToSprite)
    this.raycaster.far = distance

    const intersects = this.raycaster.intersectObjects(targets, true)
    this.raycaster.far = Infinity

    // Ignore non-meshes and the corona's own prop
    for (const intersect of intersects) {
      if (
        !(intersect.object instanceof Mesh) ||
        this.isDescendantOf(intersect.object, corona.parent!)
      ) {
        continue
      }
      return intersect.distance >= distance
    }
    return true
  }

  private isDescendantOf(obj: Object3D, ancestor: Object3D): boolean {
    let cur: Object3D | null = obj
    while (cur != null) {
      if (cur === ancestor) {
        return true
      }
      cur = cur.parent
    }
    return false
  }

  private setBuildMode(enabled: boolean) {
    if (!this.cameras) {
      return
    }
    if (enabled) {
      this.player.cancelWarp()
      for (const cam of this.cameras) {
        cam.layers.enable(1)
      }
      this.raycaster.layers.enable(1)
      this.propAnimSvc.resetTransforms(this.animatedObjects)
      this.buildSvc.updatePropSelectionBox()
    } else {
      for (const cam of this.cameras) {
        cam.layers.disable(1)
      }
      this.raycaster.layers.disable(1)
      this.propAnimSvc.resetAnimations(this.animatedObjects)
    }
    this.pointerDirty = true
  }
}
