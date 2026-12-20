import {effect, inject, Service, signal} from '@angular/core'
import {
  Group,
  ImageBitmapLoader,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Texture
} from 'three'
import {AudioService} from '../engine/audio.service'
import {SettingsService} from '../settings/settings.service'
import {COLORS, TERRAIN_PAGE_SIZE} from '../utils/constants'
import {applyTextureFiltering, disposeMaterial} from '../utils/three'
import {rgbToHex} from '../utils/utils'
import {LightingService} from './lighting.service'
import {MediaProxyService} from './media-proxy.service'
import {PropService} from './prop.service'

export interface WaterData {
  enabled?: boolean
  color?: number[]
  offset?: number
  wave_move?: number
  surface_move?: number
  speed?: number
  opacity?: number
  texture_bottom?: string
  texture_top?: string
  under_view?: number
  sound_enter?: string
  sound_exit?: string
}

export interface WaterState {
  enabled: boolean
  color: number
  offset: number
  waveMove: number
  surfaceMove: number
  speed: number
  opacity: number
  textureBottom: string
  textureTop: string
  underView: number
  soundEnter: string
  soundExit: string
}

const defaultWaterState: WaterState = {
  enabled: false,
  color: COLORS.cyan,
  offset: 0,
  waveMove: 0,
  surfaceMove: 0,
  speed: 1,
  opacity: 128,
  textureBottom: '',
  textureTop: '',
  underView: 120,
  soundEnter: '',
  soundExit: ''
}

@Service()
export class WaterService {
  readonly group = new Group()
  readonly waterState = signal<WaterState>({...defaultWaterState})

  private readonly audioSvc = inject(AudioService)
  private readonly lightingSvc = inject(LightingService)
  private readonly mediaProxy = inject(MediaProxyService)
  private readonly propSvc = inject(PropService)
  private readonly settings = inject(SettingsService)

  private textureFiltering = true
  private wasInWater: boolean | null = null
  private textureLoader = new ImageBitmapLoader().setOptions({
    imageOrientation: 'flipY'
  })
  private waterBottomGeom: PlaneGeometry | null = null
  private waterTopGeom: PlaneGeometry | null = null
  private waterBottomMaterials: MeshLambertMaterial[] = []
  private waterTopMaterials: MeshLambertMaterial[] = []
  private readonly waterUniforms = {
    uWaveTime: {value: 0},
    uWaveMove: {value: 0},
    uSurfaceMove: {value: 0}
  }
  private waterPages = new Set<string>()
  private lastPageKey = ''

  constructor() {
    this.group.name = 'water'
    effect(() => {
      const filtering = this.settings.select('textureFiltering')() ?? true
      if (filtering === this.textureFiltering) {
        return
      }
      this.textureFiltering = filtering
      for (const mat of [
        ...this.waterTopMaterials,
        ...this.waterBottomMaterials
      ]) {
        if (mat.map) {
          applyTextureFiltering(mat.map, filtering)
        }
      }
    })
  }

  animate(delta: number) {
    const {enabled, waveMove, surfaceMove, speed} = this.waterState()
    if (enabled && (waveMove !== 0 || surfaceMove !== 0)) {
      this.waterUniforms.uWaveTime.value =
        (this.waterUniforms.uWaveTime.value + delta * speed * 2) %
        (Math.PI * 10)
    }
  }

  get inWater(): boolean {
    return this.wasInWater === true
  }

  resetInWater() {
    this.wasInWater = null
  }

  updateCameraY(cameraY: number) {
    const water = this.waterState()
    const inWater = water.enabled && this.group.position.y >= cameraY
    if (inWater === this.wasInWater) {
      return
    }
    const prev = this.wasInWater
    this.wasInWater = inWater
    this.lightingSvc.waterFog.update((f) => ({
      ...f,
      enabled: inWater
    }))
    if (prev === null) {
      return
    }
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
  }

  setWater(water: WaterData | null = null, reset = false) {
    if (!water?.enabled || reset) {
      this.wasInWater = null
    }
    if ((!water?.enabled || reset) && this.waterTopGeom != null) {
      this.group.clear()
      this.waterTopGeom.dispose()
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
    const waveMove = Number.isFinite(water.wave_move) ? water.wave_move! : 0
    const surfaceMove = Number.isFinite(water.surface_move)
      ? water.surface_move!
      : 0
    const speed = Number.isFinite(water.speed) ? water.speed! : 1
    const segments = waveMove !== 0 || surfaceMove !== 0 ? TERRAIN_PAGE_SIZE : 1

    if (this.waterTopGeom == null) {
      this.createWaterGeometries(segments)

      const bottomMat = new MeshLambertMaterial({
        transparent: true,
        depthWrite: false
      })
      const topMat = new MeshLambertMaterial({
        transparent: true,
        depthWrite: false
      })
      this.applyWaterWaveShader(bottomMat)
      this.applyWaterWaveShader(topMat)
      this.waterBottomMaterials = [bottomMat]
      this.waterTopMaterials = [topMat]
    } else if (this.waterTopGeom.parameters.widthSegments !== segments) {
      this.createWaterGeometries(segments)
    }

    this.waterUniforms.uWaveMove.value = waveMove
    this.waterUniforms.uSurfaceMove.value = surfaceMove

    if (water.offset != null && Number.isFinite(water.offset)) {
      this.group.position.setY(water.offset)
      this.group.updateMatrixWorld()
    }
    this.waterState.set({
      enabled: true,
      color,
      offset: this.group.position.y,
      waveMove,
      surfaceMove,
      speed,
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

  getWaterPages(playerX: number, playerZ: number, radius: number) {
    if (!this.waterState().enabled || this.waterTopGeom == null) {
      return
    }
    const centerOffset = (TERRAIN_PAGE_SIZE * 10) / 2
    const pageX = Math.floor(
      (playerX + centerOffset) / (TERRAIN_PAGE_SIZE * 10)
    )
    const pageZ = Math.floor(
      (playerZ + centerOffset) / (TERRAIN_PAGE_SIZE * 10)
    )
    const checkKey = `${pageX}_${pageZ}_${radius}`
    if (this.lastPageKey === checkKey) {
      return
    }
    this.lastPageKey = checkKey

    for (let i = -radius; i <= radius; i++) {
      for (let j = -radius; j <= radius; j++) {
        const px = pageX + i
        const pz = pageZ + j
        const key = `${px}_${pz}`
        if (!this.waterPages.has(key)) {
          this.setWaterPage(px, pz)
        }
      }
    }
  }

  private createWaterGeometries(segments: number) {
    this.waterTopGeom?.dispose()
    this.waterBottomGeom?.dispose()
    this.waterTopGeom = new PlaneGeometry(
      TERRAIN_PAGE_SIZE * 10,
      TERRAIN_PAGE_SIZE * 10,
      segments,
      segments
    )
    this.waterTopGeom.rotateX(-Math.PI / 2)
    this.waterTopGeom.addGroup(0, this.waterTopGeom.getIndex()!.count, 0)
    this.waterBottomGeom = new PlaneGeometry(
      TERRAIN_PAGE_SIZE * 10,
      TERRAIN_PAGE_SIZE * 10,
      segments,
      segments
    )
    this.waterBottomGeom.rotateX(Math.PI / 2)
    this.waterBottomGeom.addGroup(0, this.waterBottomGeom.getIndex()!.count, 0)
    for (const page of this.group.children) {
      ;(page.children[0] as Mesh).geometry = this.waterTopGeom
      ;(page.children[1] as Mesh).geometry = this.waterBottomGeom
    }
  }

  private applyWaterWaveShader(material: MeshLambertMaterial) {
    material.customProgramCacheKey = () => 'water-waves'
    material.onBeforeCompile = (shader) => {
      shader.uniforms['uWaveTime'] = this.waterUniforms.uWaveTime
      shader.uniforms['uWaveMove'] = this.waterUniforms.uWaveMove
      shader.uniforms['uSurfaceMove'] = this.waterUniforms.uSurfaceMove
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uWaveTime;
uniform float uWaveMove;
uniform float uSurfaceMove;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
if (uWaveMove != 0.0 || uSurfaceMove != 0.0) {
  vec3 worldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  float p1 = worldPos.x * 0.12 + worldPos.z * 0.07 + uWaveTime;
  float p2 = worldPos.x * 0.06 - worldPos.z * 0.11 + uWaveTime * 0.8;
  transformed.y += (sin(p1) + cos(p2)) * 0.5 * uWaveMove;
  transformed.x += cos(p1) * uSurfaceMove;
  transformed.z += sin(p2) * uSurfaceMove;
}`
        )
    }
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
      applyTextureFiltering(texture, this.textureFiltering)
      material.map = texture
      material.needsUpdate = true
    })
  }

  private setWaterPage(xPage: number, zPage: number) {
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
    this.group.add(waterPage)
    this.waterPages.add(waterPage.name)
  }
}
