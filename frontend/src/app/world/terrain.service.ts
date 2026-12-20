import type {Observable} from 'rxjs'
import type {Vector3} from 'three'
import type {BVHOptions, MeshBVH} from 'three-mesh-bvh'
import {effect, inject, Service, signal} from '@angular/core'
import {catchError, EMPTY, finalize, forkJoin, from, map, of} from 'rxjs'
import {
  BufferAttribute,
  ClampToEdgeWrapping,
  Group,
  ImageBitmapLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  Mesh,
  MeshLambertMaterial,
  NearestFilter,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Texture
} from 'three'
import {BVHHelper} from 'three-mesh-bvh'
import type {PropCtl} from '../engine/build.service'
import {environment} from '../../environments/environment'
import {AudioService} from '../engine/audio.service'
import {BuildService} from '../engine/build.service'
import {EngineService} from '../engine/engine.service'
import {SettingsService} from '../settings/settings.service'
import {COLORS, TERRAIN_HOLE_FLAG, TERRAIN_PAGE_SIZE} from '../utils/constants'
import {disposeMaterial} from '../utils/three'
import {rgbToHex} from '../utils/utils'
import {LightingService} from './lighting.service'
import {MediaProxyService} from './media-proxy.service'
import {PropService} from './prop.service'
import {WorldApiService} from './world-api.service'

export interface WaterData {
  enabled?: boolean
  color?: number[]
  offset?: number
  opacity?: number
  texture_bottom?: string
  texture_top?: string
  under_view?: number
  sound_enter?: string
  sound_exit?: string
}

export interface TerrainData {
  enabled: boolean
  offset: number
}

export interface WaterState {
  enabled: boolean
  color: number
  offset: number
  opacity: number
  textureBottom: string
  textureTop: string
  underView: number
  soundEnter: string
  soundExit: string
}

const defaultTerrainState: TerrainData = {enabled: false, offset: 0}
const defaultWaterState: WaterState = {
  enabled: false,
  color: COLORS.cyan,
  offset: 0,
  opacity: 128,
  textureBottom: '',
  textureTop: '',
  underView: 120,
  soundEnter: '',
  soundExit: ''
}

interface CopiedCell {
  height: number
  texture: number
  rotation: number
  hole: boolean
}

@Service()
export class TerrainService {
  readonly terrainState = signal<TerrainData>({...defaultTerrainState})
  readonly waterState = signal<WaterState>({...defaultWaterState})
  hasCopiedCell = signal(false)
  private terrain: Group | null = null
  private water: Group | null = null
  private readonly worldApi = inject(WorldApiService)
  private readonly audioSvc = inject(AudioService)
  private readonly buildSvc = inject(BuildService)
  private readonly engineSvc = inject(EngineService)
  private readonly lightingSvc = inject(LightingService)
  private readonly mediaProxy = inject(MediaProxyService)
  private readonly propSvc = inject(PropService)
  private readonly settings = inject(SettingsService)
  private copiedCell: CopiedCell | null = null
  private textureFiltering = true
  private wasInWater = false
  private textureLoader = new ImageBitmapLoader().setOptions({
    imageOrientation: 'flipY'
  })
  private terrainMaterials: MeshLambertMaterial[] = []
  private waterBottomGeom: PlaneGeometry | null = null
  private waterTopGeom: PlaneGeometry | null = null
  private waterBottomMaterials: MeshLambertMaterial[] = []
  private waterTopMaterials: MeshLambertMaterial[] = []
  private waterPages = new Set<string>()
  private loadingPages = new Set<string>()
  private lastPageKey = ''

  constructor() {
    this.buildSvc.cellControl.subscribe(({action, cameraDirection}) => {
      this.handleCellControl(action, cameraDirection)
    })
    effect(() => {
      const filtering = this.settings.select('textureFiltering')() ?? true
      if (filtering === this.textureFiltering) {
        return
      }
      this.textureFiltering = filtering
      const textures = new Set<Texture>()
      for (const mat of [
        ...this.terrainMaterials,
        ...this.waterTopMaterials,
        ...this.waterBottomMaterials
      ]) {
        if (mat.map) {
          textures.add(mat.map)
        }
      }
      for (const texture of textures) {
        this.applyTextureFiltering(texture)
      }
    })
    effect(() => {
      const inWater = this.engineSvc.inWater()
      if (inWater === this.wasInWater) {
        return
      }
      this.wasInWater = inWater
      const water = this.waterState()
      const sound = water.enabled
        ? inWater
          ? water.soundEnter
          : water.soundExit
        : ''
      if (!sound) {
        return
      }
      const file = /\.[a-z0-9]+$/i.test(sound) ? sound : `${sound}.wav`
      this.mediaProxy.loadAudio(file, this.propSvc.audioPath, (buf) =>
        this.audioSvc.playNoise(buf)
      )
    })
  }

  setWater(water: WaterData | null = null, reset = false) {
    if ((!water?.enabled || reset) && this.water != null) {
      this.engineSvc.removeWorldObject(this.water)
      this.waterTopGeom?.dispose()
      this.waterBottomGeom?.dispose()
      this.waterTopGeom = null
      this.waterBottomGeom = null
      for (const mat of [
        ...this.waterTopMaterials,
        ...this.waterBottomMaterials
      ]) {
        disposeMaterial(mat)
      }
      this.waterTopMaterials = []
      this.waterBottomMaterials = []
      this.waterPages.clear()
      this.water = null
      this.lastPageKey = ''
    }
    if (!water?.enabled) {
      this.waterState.set({...defaultWaterState})
      this.lightingSvc.waterFog.update((f) => ({...f, enabled: false}))
      return
    }
    this.lastPageKey = ''

    const color = rgbToHex(
      ...((water.color || [0, 255, 255]) as [number, number, number])
    )
    const opacity = water.opacity ?? 128
    const underView = water.under_view ?? 120

    if (this.water == null) {
      this.water = new Group()
      this.water.name = 'water'

      this.waterTopGeom = new PlaneGeometry(
        TERRAIN_PAGE_SIZE * 10,
        TERRAIN_PAGE_SIZE * 10
      )
      this.waterTopGeom.rotateX(-Math.PI / 2)
      this.waterTopGeom.addGroup(0, this.waterTopGeom.getIndex()!.count, 0)
      this.waterBottomGeom = new PlaneGeometry(
        TERRAIN_PAGE_SIZE * 10,
        TERRAIN_PAGE_SIZE * 10
      )
      this.waterBottomGeom.rotateX(Math.PI / 2)
      this.waterBottomGeom.addGroup(
        0,
        this.waterBottomGeom.getIndex()!.count,
        0
      )

      this.waterBottomMaterials = [
        new MeshLambertMaterial({transparent: true, depthWrite: false})
      ]
      this.waterTopMaterials = [
        new MeshLambertMaterial({transparent: true, depthWrite: false})
      ]
      this.engineSvc.addWorldObject(this.water)
    }

    if (water.offset != null && Number.isFinite(water.offset)) {
      this.water.position.setY(water.offset)
      this.water.updateMatrixWorld()
    }
    this.waterState.set({
      enabled: true,
      color,
      offset: this.water.position.y,
      opacity,
      textureBottom: water.texture_bottom || '',
      textureTop: water.texture_top || '',
      underView,
      soundEnter: water.sound_enter || '',
      soundExit: water.sound_exit || ''
    })
    for (const mat of [
      ...this.waterTopMaterials,
      ...this.waterBottomMaterials
    ]) {
      mat.color.setHex(color)
      mat.opacity = opacity / 255
      mat.needsUpdate = true
    }

    this.loadWaterTexture(this.waterBottomMaterials[0], water.texture_bottom)
    this.loadWaterTexture(this.waterTopMaterials[0], water.texture_top)
    this.lightingSvc.waterFog.update((f) => ({
      ...f,
      color,
      far: underView
    }))
  }

  setTerrainOffset(offset: number) {
    if (this.terrain == null || !Number.isFinite(offset)) {
      return
    }
    this.terrain.position.setY(offset)
    this.terrain.updateMatrixWorld()
    this.terrainState.update((s) => ({...s, offset}))
  }

  private loadWaterTexture(
    material: MeshLambertMaterial,
    textureName?: string
  ) {
    const url = textureName
      ? `${this.propSvc.path()}/textures/${textureName}.jpg`
      : ''
    if (material.userData.textureUrl === url) {
      return
    }
    material.userData.textureUrl = url
    if (!url) {
      material.map?.dispose()
      material.map = null
      material.needsUpdate = true
      return
    }
    this.textureLoader.load(url, (bitmap) => {
      if (
        material.userData.textureUrl !== url ||
        !bitmap ||
        bitmap.width === 0 ||
        bitmap.height === 0
      ) {
        return
      }
      material.map?.dispose()
      const texture = new Texture(
        bitmap,
        Texture.DEFAULT_MAPPING,
        RepeatWrapping,
        RepeatWrapping
      )
      texture.colorSpace = SRGBColorSpace
      texture.repeat.set(TERRAIN_PAGE_SIZE, TERRAIN_PAGE_SIZE)
      this.applyTextureFiltering(texture)
      material.map = texture
      material.needsUpdate = true
    })
  }

  setTerrain(terrain: TerrainData | null = null) {
    this.buildSvc.deselectCell()
    if (this.terrain != null) {
      this.engineSvc.removeWorldObject(this.terrain)
    }
    this.terrainMaterials.forEach((mat) => disposeMaterial(mat))
    this.terrainMaterials = []
    this.loadingPages.clear()
    this.lastPageKey = ''
    if (!terrain?.enabled) {
      this.terrain = null
      this.terrainState.set({...defaultTerrainState})
      return
    }

    const offset = Number.isFinite(terrain.offset) ? terrain.offset : 0
    this.terrainState.set({enabled: true, offset})
    const terrainGroup = new Group()
    terrainGroup.name = 'terrain'
    terrainGroup.userData.pageMap = new Map<string, Mesh>()
    this.terrain = terrainGroup

    const textureObservables: Observable<Texture | null>[] = []

    for (let j = 0; j < 63; j++) {
      textureObservables.push(
        from(
          this.textureLoader.loadAsync(
            `${this.propSvc.path()}/textures/terrain${j}.jpg`
          )
        ).pipe(
          map((bitmap) => {
            if (!bitmap || bitmap.width === 0 || bitmap.height === 0) {
              return null
            }
            const baseTexture = new Texture(
              bitmap,
              Texture.DEFAULT_MAPPING,
              ClampToEdgeWrapping,
              ClampToEdgeWrapping
            )
            baseTexture.colorSpace = SRGBColorSpace
            this.applyTextureFiltering(baseTexture)
            return baseTexture
          }),
          catchError(() => of(null))
        )
      )
    }

    forkJoin(textureObservables).subscribe((baseTextures) => {
      if (this.terrain !== terrainGroup) {
        for (const tex of baseTextures) {
          tex?.dispose()
        }
        return
      }
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 64; j++) {
          const terrainTexture = j < 63 ? baseTextures[j] : null
          const material = new MeshLambertMaterial({map: terrainTexture})
          if (terrainTexture != null) {
            this.applyClampedCellShader(material, i)
          }
          this.terrainMaterials.push(material)
        }
      }

      this.terrain.position.setY(this.terrainState().offset)
      this.engineSvc.addWorldObject(this.terrain)
      this.terrain.updateMatrixWorld()
    })
  }

  private applyClampedCellShader(
    material: MeshLambertMaterial,
    rotation: number
  ) {
    material.customProgramCacheKey = () => 'terrain-clamped'
    material.onBeforeCompile = (shader) => {
      shader.uniforms['uTerrainRot'] = {value: rotation}
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <uv_pars_vertex>',
          `#include <uv_pars_vertex>
varying vec2 vCellCoord;
flat varying vec2 vCellOrigin;`
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
vCellCoord = uv * ${TERRAIN_PAGE_SIZE}.0;
vCellOrigin = vCellCoord - vec2(1.0);`
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <uv_pars_fragment>',
          `#include <uv_pars_fragment>
uniform int uTerrainRot;
varying vec2 vCellCoord;
flat varying vec2 vCellOrigin;`
        )
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
  vec2 cellUv = clamp(vCellCoord - vCellOrigin, 0.0, 1.0);
  vec2 ddx = dFdx(vCellCoord);
  vec2 ddy = dFdy(vCellCoord);
  vec2 rotUv = cellUv;
  vec2 rotDdx = ddx;
  vec2 rotDdy = ddy;
  if (uTerrainRot == 1) {
    rotUv = vec2(cellUv.y, 1.0 - cellUv.x);
    rotDdx = vec2(ddx.y, -ddx.x);
    rotDdy = vec2(ddy.y, -ddy.x);
  } else if (uTerrainRot == 2) {
    rotUv = vec2(1.0 - cellUv.x, 1.0 - cellUv.y);
    rotDdx = -ddx;
    rotDdy = -ddy;
  } else if (uTerrainRot == 3) {
    rotUv = vec2(1.0 - cellUv.y, cellUv.x);
    rotDdx = vec2(-ddx.y, ddx.x);
    rotDdy = vec2(-ddy.y, ddy.x);
  }
  diffuseColor *= textureGrad(map, rotUv, rotDdx, rotDdy);
#endif`
        )
    }
  }

  getTerrainPages(
    playerX: number,
    playerZ: number,
    radius: number,
    worldId: number
  ) {
    if (this.terrain == null && this.water == null) {
      return
    }
    // Since the pages are centered, we need to add an offset
    const centerOffset = (TERRAIN_PAGE_SIZE * 10) / 2
    const pageX: number = Math.floor(
      (playerX + centerOffset) / (TERRAIN_PAGE_SIZE * 10)
    )
    const pageZ: number = Math.floor(
      (playerZ + centerOffset) / (TERRAIN_PAGE_SIZE * 10)
    )
    const checkKey = `${worldId}_${pageX}_${pageZ}_${radius}`
    if (this.lastPageKey === checkKey) {
      return
    }
    this.lastPageKey = checkKey

    const pages: [number, number][] = []
    for (let i = -radius; i <= radius; i++) {
      for (let j = -radius; j <= radius; j++) {
        pages.push([pageX + i, pageZ + j])
      }
    }

    pages.sort((a, b) => {
      const distSqA = (a[0] - pageX) ** 2 + (a[1] - pageZ) ** 2
      const distSqB = (b[0] - pageX) ** 2 + (b[1] - pageZ) ** 2
      return distSqA - distSqB
    })

    const pageMap = this.terrain?.userData.pageMap as
      | Map<string, Mesh>
      | undefined
    for (const [px, pz] of pages) {
      const key = `${px}_${pz}`
      if (
        this.terrain != null &&
        !pageMap?.has(key) &&
        !this.loadingPages.has(key)
      ) {
        this.setTerrainPage(px, pz, worldId)
      }
      if (this.water != null && !this.waterPages.has(key)) {
        this.setWaterPage(px, pz)
      }
    }
  }

  private setTerrainPage(xPage: number, zPage: number, worldId: number) {
    if (this.terrain == null) {
      // Terrain is disabled or not ready
      return
    }

    const terrainGroup = this.terrain
    const pageKey = `${xPage}_${zPage}`
    this.loadingPages.add(pageKey)

    this.worldApi
      .getTerrain(worldId, xPage, zPage)
      .pipe(
        catchError(() => EMPTY),
        finalize(() => this.loadingPages.delete(pageKey))
      )
      .subscribe((elevData) => {
        if (this.terrain !== terrainGroup) {
          return
        }
        const geometry = new PlaneGeometry(
          TERRAIN_PAGE_SIZE * 10,
          TERRAIN_PAGE_SIZE * 10,
          TERRAIN_PAGE_SIZE,
          TERRAIN_PAGE_SIZE
        )
        geometry.rotateX(-Math.PI / 2)

        const positions = geometry.getAttribute('position') as BufferAttribute
        const stride = TERRAIN_PAGE_SIZE + 1
        for (let z = 0; z < TERRAIN_PAGE_SIZE; z++) {
          const rowOffset = z * TERRAIN_PAGE_SIZE
          const vertexRow = z * stride
          for (let x = 0; x < TERRAIN_PAGE_SIZE; x++) {
            positions.setY(
              vertexRow + x,
              elevData[rowOffset + x]?.[1] / 100 || 0
            )
          }
        }

        const textures = new Uint16Array(TERRAIN_PAGE_SIZE * TERRAIN_PAGE_SIZE)
        for (let k = 0; k < TERRAIN_PAGE_SIZE * TERRAIN_PAGE_SIZE; k++) {
          const raw = elevData[k] == null ? 0 : elevData[k][0]
          textures[k] = raw === 254 ? TERRAIN_HOLE_FLAG : raw
        }

        const terrainMesh = new Mesh(geometry, this.terrainMaterials)
        terrainMesh.name = pageKey
        terrainMesh.userData.textures = textures
        terrainMesh.userData.pageX = xPage
        terrainMesh.userData.pageZ = zPage
        this.rebuildPageIndices(terrainMesh)
        terrainMesh.position.set(
          xPage * TERRAIN_PAGE_SIZE * 10,
          0,
          zPage * TERRAIN_PAGE_SIZE * 10
        )
        this.terrain!.add(terrainMesh)
        ;(this.terrain!.userData.pageMap as Map<string, Mesh>).set(
          pageKey,
          terrainMesh
        )
        this.fixPageGaps(terrainMesh, xPage, zPage)
      })
  }

  setSelectedCellHeight(height: number) {
    const {page, cellX, cellZ} = this.buildSvc.selectedCell()
    if (page == null || cellX == null || cellZ == null) {
      return
    }
    const clamped =
      Math.round(Math.max(-328, Math.min(328, height)) * 100) / 100
    this.setCellHeight(page, cellX, cellZ, clamped)
    this.buildSvc.selectedCell.update((cell) => ({...cell, height: clamped}))
    this.buildSvc.refreshCellSelection()
  }

  setSelectedCellTexture(texture: number) {
    const {page, cellX, cellZ, rotation, hole} = this.buildSvc.selectedCell()
    if (page == null || cellX == null || cellZ == null) {
      return
    }
    const clamped = Math.max(0, Math.min(62, Math.trunc(texture)))
    this.setCellTexture(
      page,
      cellX,
      cellZ,
      clamped,
      rotation ?? 0,
      hole ?? false
    )
    this.buildSvc.selectedCell.update((cell) => ({...cell, texture: clamped}))
  }

  rotateSelectedCell(delta: 1 | -1) {
    const {page, cellX, cellZ, texture, rotation, hole} =
      this.buildSvc.selectedCell()
    if (page == null || cellX == null || cellZ == null) {
      return
    }
    const nextRotation = ((rotation ?? 0) + delta + 4) & 3
    this.setCellTexture(
      page,
      cellX,
      cellZ,
      texture ?? 0,
      nextRotation,
      hole ?? false
    )
    this.buildSvc.selectedCell.update((cell) => ({
      ...cell,
      rotation: nextRotation
    }))
  }

  setSelectedCellHole(hole: boolean) {
    const {page, cellX, cellZ, texture, rotation} = this.buildSvc.selectedCell()
    if (page == null || cellX == null || cellZ == null) {
      return
    }
    this.setCellTexture(page, cellX, cellZ, texture ?? 0, rotation ?? 0, hole)
    this.buildSvc.selectedCell.update((cell) => ({...cell, hole}))
  }

  copySelectedCell() {
    const {height, texture, rotation, hole} = this.buildSvc.selectedCell()
    if (height == null) {
      return
    }
    this.copiedCell = {
      height,
      texture: texture ?? 0,
      rotation: rotation ?? 0,
      hole: hole ?? false
    }
    this.hasCopiedCell.set(true)
  }

  pasteElevation() {
    if (this.copiedCell == null) {
      return
    }
    this.setSelectedCellHeight(this.copiedCell.height)
  }

  pasteTexture() {
    if (this.copiedCell == null) {
      return
    }
    const {page, cellX, cellZ} = this.buildSvc.selectedCell()
    if (page == null || cellX == null || cellZ == null) {
      return
    }
    const {texture, rotation, hole} = this.copiedCell
    this.setCellTexture(page, cellX, cellZ, texture, rotation, hole)
    this.buildSvc.selectedCell.update((cell) => ({
      ...cell,
      texture,
      rotation,
      hole
    }))
  }

  private handleCellControl(action: PropCtl, cameraDirection: Vector3) {
    if (action === 'deselect') {
      this.buildSvc.deselectCell()
      return
    }
    const {page, cellX, cellZ, height, hole} = this.buildSvc.selectedCell()
    if (page == null || cellX == null || cellZ == null) {
      return
    }
    const step = this.buildSvc.getEditStep()
    const [dirX, dirZ] = this.buildSvc.getCardinalDirection(cameraDirection)
    switch (action) {
      case 'up':
        this.setSelectedCellHeight((height ?? 0) + step)
        break
      case 'down':
        this.setSelectedCellHeight((height ?? 0) - step)
        break
      case 'forward':
        this.stepSelectedCell(page, cellX, cellZ, dirX, dirZ)
        break
      case 'backward':
        this.stepSelectedCell(page, cellX, cellZ, -dirX, -dirZ)
        break
      case 'left':
        this.stepSelectedCell(page, cellX, cellZ, dirZ, -dirX)
        break
      case 'right':
        this.stepSelectedCell(page, cellX, cellZ, -dirZ, dirX)
        break
      case 'rotY':
        this.rotateSelectedCell(1)
        break
      case 'rotnY':
        this.rotateSelectedCell(-1)
        break
      case 'copy':
        this.copySelectedCell()
        break
      case 'delete':
        this.setSelectedCellHole(!(hole ?? false))
        break
      default:
        break
    }
  }

  private stepSelectedCell(
    page: Mesh,
    cellX: number,
    cellZ: number,
    dx: number,
    dz: number
  ) {
    let nextX = cellX + dx
    let nextZ = cellZ + dz
    let pageX = page.userData.pageX as number
    let pageZ = page.userData.pageZ as number

    if (nextX < 0) {
      pageX--
      nextX = TERRAIN_PAGE_SIZE - 1
    } else if (nextX >= TERRAIN_PAGE_SIZE) {
      pageX++
      nextX = 0
    }
    if (nextZ < 0) {
      pageZ--
      nextZ = TERRAIN_PAGE_SIZE - 1
    } else if (nextZ >= TERRAIN_PAGE_SIZE) {
      pageZ++
      nextZ = 0
    }

    const targetPage =
      pageX === page.userData.pageX && pageZ === page.userData.pageZ
        ? page
        : this.getPage(pageX, pageZ)
    if (targetPage != null) {
      this.buildSvc.selectCellAt(targetPage, nextX, nextZ)
    }
  }

  private updatePageVertex(
    page: Mesh | undefined,
    vertexIdx: number,
    height: number
  ) {
    if (page == null) {
      return
    }
    const positions = page.geometry.getAttribute('position') as BufferAttribute
    positions.setY(vertexIdx, height)
    positions.needsUpdate = true
    page.geometry.computeVertexNormals()
    this.refitTerrainBVH(page)
  }

  private setCellHeight(
    page: Mesh,
    cellX: number,
    cellZ: number,
    height: number
  ) {
    const stride = TERRAIN_PAGE_SIZE + 1
    const northRow = TERRAIN_PAGE_SIZE * stride
    this.updatePageVertex(page, cellZ * stride + cellX, height)

    const xPage = page.userData.pageX as number
    const zPage = page.userData.pageZ as number
    if (cellZ === 0) {
      this.updatePageVertex(
        this.getPage(xPage, zPage - 1),
        northRow + cellX,
        height
      )
    }
    if (cellX === 0) {
      this.updatePageVertex(
        this.getPage(xPage - 1, zPage),
        cellZ * stride + TERRAIN_PAGE_SIZE,
        height
      )
    }
    if (cellX === 0 && cellZ === 0) {
      this.updatePageVertex(
        this.getPage(xPage - 1, zPage - 1),
        northRow + TERRAIN_PAGE_SIZE,
        height
      )
    }
  }

  private setCellTexture(
    page: Mesh,
    cellX: number,
    cellZ: number,
    texture: number,
    rotation: number,
    hole: boolean
  ) {
    const textures = page.userData.textures as Uint16Array
    const idx = cellZ * TERRAIN_PAGE_SIZE + cellX
    const prevHole = (textures[idx] & TERRAIN_HOLE_FLAG) !== 0
    const nextValue =
      ((rotation & 3) << 6) | (texture & 63) | (hole ? TERRAIN_HOLE_FLAG : 0)
    if (textures[idx] === nextValue) {
      return
    }
    textures[idx] = nextValue
    this.rebuildPageIndices(page)
    if (prevHole !== hole) {
      page.geometry.computeVertexNormals()
    }
    this.updateTerrainBVH(page)
  }

  private rebuildPageIndices(terrainMesh: Mesh) {
    const geometry = terrainMesh.geometry
    const textures = terrainMesh.userData.textures as Uint16Array
    const stride = TERRAIN_PAGE_SIZE + 1
    const buckets = new Map<number, number[]>()
    let totalIndices = 0

    for (let z = 0; z < TERRAIN_PAGE_SIZE; z++) {
      const rowOffset = z * TERRAIN_PAGE_SIZE
      const vertexRow = z * stride
      for (let x = 0; x < TERRAIN_PAGE_SIZE; x++) {
        const raw = textures[rowOffset + x]
        if ((raw & TERRAIN_HOLE_FLAG) !== 0) {
          // Empty cell
          continue
        }
        const texture = raw & 0xff
        let bucket = buckets.get(texture)
        if (bucket === undefined) {
          bucket = []
          buckets.set(texture, bucket)
        }
        const a = vertexRow + x
        const b = a + stride
        const c = b + 1
        const d = a + 1
        bucket.push(a, b, d, b, c, d)
        totalIndices += 6
      }
    }

    const groupedIndices = new Uint16Array(totalIndices)
    geometry.clearGroups()
    let offset = 0
    for (const [texture, bucket] of buckets) {
      groupedIndices.set(bucket, offset)
      geometry.addGroup(offset, bucket.length, texture)
      offset += bucket.length
    }

    geometry.setIndex(new BufferAttribute(groupedIndices, 1))
  }

  private getPage(xPage: number, zPage: number) {
    return (
      this.terrain?.userData.pageMap as Map<string, Mesh> | undefined
    )?.get(`${xPage}_${zPage}`)
  }

  /**
   * Fix the height gaps between the pages
   * Called only once per new page and calculate the BVH (or recalculate for neighbors)
   *
   * @param page Terrain page mesh
   * @param xPage X coordinate for page
   * @param zPage Z coordinate for page
   */
  private fixPageGaps(page: Mesh, xPage: number, zPage: number) {
    const pages = {
      north: this.getPage(xPage, zPage + 1),
      west: this.getPage(xPage + 1, zPage),
      south: this.getPage(xPage, zPage - 1),
      east: this.getPage(xPage - 1, zPage),
      northWest: this.getPage(xPage + 1, zPage + 1),
      southEast: this.getPage(xPage - 1, zPage - 1)
    }

    const stride = TERRAIN_PAGE_SIZE + 1
    const northRow = TERRAIN_PAGE_SIZE * stride
    const nwCorner = northRow + TERRAIN_PAGE_SIZE
    const positions = page.geometry.getAttribute('position')
    let pageModified = false

    if (pages.north) {
      const northPositions = pages.north.geometry.getAttribute('position')
      for (let i = 0; i < TERRAIN_PAGE_SIZE; i++) {
        positions.setY(northRow + i, northPositions.getY(i))
      }
      pageModified = true
    }
    if (pages.west) {
      const westPositions = pages.west.geometry.getAttribute('position')
      for (let i = 0; i < TERRAIN_PAGE_SIZE; i++) {
        positions.setY(
          i * stride + TERRAIN_PAGE_SIZE,
          westPositions.getY(i * stride)
        )
      }
      pageModified = true
    }
    if (pages.south) {
      const southPositions = pages.south.geometry.getAttribute('position')
      for (let i = 0; i < TERRAIN_PAGE_SIZE; i++) {
        southPositions.setY(northRow + i, positions.getY(i))
      }
      southPositions.needsUpdate = true
      pages.south.geometry.computeVertexNormals()
      this.refitTerrainBVH(pages.south)
    }
    if (pages.east) {
      const eastPositions = pages.east.geometry.getAttribute('position')
      for (let i = 0; i < TERRAIN_PAGE_SIZE; i++) {
        eastPositions.setY(
          i * stride + TERRAIN_PAGE_SIZE,
          positions.getY(i * stride)
        )
      }
      eastPositions.needsUpdate = true
      pages.east.geometry.computeVertexNormals()
      this.refitTerrainBVH(pages.east)
    }
    if (pages.northWest) {
      const nwPositions = pages.northWest.geometry.getAttribute('position')
      positions.setY(nwCorner, nwPositions.getY(0))
      pageModified = true
    }
    if (pages.southEast) {
      const sePositions = pages.southEast.geometry.getAttribute('position')
      sePositions.setY(nwCorner, positions.getY(0))
      sePositions.needsUpdate = true
      pages.southEast.geometry.computeVertexNormals()
      this.refitTerrainBVH(pages.southEast)
    }
    if (pageModified) {
      positions.needsUpdate = true
    }
    page.geometry.computeVertexNormals()
    this.updateTerrainBVH(page)
  }

  private setWaterPage(xPage: number, zPage: number) {
    if (this.water == null) {
      // Water is disabled or not ready
      return
    }

    const waterPage = new Group()
    waterPage.name = `${xPage}_${zPage}`
    const waterTop = new Mesh(this.waterTopGeom!, this.waterTopMaterials)
    const waterBottom = new Mesh(
      this.waterBottomGeom!,
      this.waterBottomMaterials
    )
    waterTop.renderOrder = -1
    waterBottom.renderOrder = -1
    waterPage.add(waterTop, waterBottom)
    waterPage.position.set(
      xPage * TERRAIN_PAGE_SIZE * 10,
      0,
      zPage * TERRAIN_PAGE_SIZE * 10
    )
    this.water.add(waterPage)
    this.waterPages.add(waterPage.name)
  }

  private refitTerrainBVH(terrainMesh: Mesh) {
    if (terrainMesh == null) {
      return
    }
    const boundsTree = terrainMesh.geometry.boundsTree as MeshBVH | undefined
    if (boundsTree == null) {
      this.updateTerrainBVH(terrainMesh)
      return
    }
    boundsTree.refit()
    if (environment.debug && terrainMesh.userData.bvhHelper != null) {
      terrainMesh.userData.bvhHelper.update()
    }
  }

  private updateTerrainBVH(terrainMesh: Mesh) {
    if (terrainMesh == null) {
      return
    }

    // If the mesh is empty (no faces): we don't need a bounds tree
    if (terrainMesh.geometry.getIndex()!.array.length === 0) {
      terrainMesh.geometry.boundsTree = undefined
      return
    }
    // Force indirect (experimental) to avoid messed up faces
    terrainMesh.geometry.computeBoundsTree({indirect: true} as BVHOptions)
    if (!environment.debug) {
      return
    }
    // Display BVH
    if (terrainMesh.userData.bvhHelper == null) {
      terrainMesh.userData.bvhHelper = new BVHHelper(terrainMesh, 20)
      terrainMesh.parent!.add(terrainMesh.userData.bvhHelper)
    } else {
      terrainMesh.userData.bvhHelper.update()
    }
  }

  private applyTextureFiltering(texture: Texture) {
    texture.minFilter = this.textureFiltering
      ? LinearMipmapLinearFilter
      : LinearMipmapNearestFilter
    texture.magFilter = this.textureFiltering ? LinearFilter : NearestFilter
    texture.needsUpdate = true
  }
}
