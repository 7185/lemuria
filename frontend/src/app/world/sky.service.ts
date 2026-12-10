import type {Texture} from 'three'
import {effect, inject, Service, signal} from '@angular/core'
import {applyTextureToMat} from '@lemuria/rwx-loader'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3
} from 'three'
import {colorHexToStr, colorStrToHex, hexToRgb, rgbToHex} from '../utils/utils'
import {PropService} from './prop.service'

export interface CloudLayer {
  texture: string
  mask: string
  tile: number
  speed_x: number
  speed_z: number
  opacity: number
}

export interface SkyData {
  skybox: string
  top_color: [number, number, number]
  north_color: [number, number, number]
  east_color: [number, number, number]
  south_color: [number, number, number]
  west_color: [number, number, number]
  bottom_color: [number, number, number]
  clouds?: {
    layer1?: Partial<CloudLayer>
    layer2?: Partial<CloudLayer>
    layer3?: Partial<CloudLayer>
  }
}

const defaultCloudLayer = (layer?: Partial<CloudLayer>): CloudLayer => ({
  texture: String(layer?.texture || ''),
  mask: String(layer?.mask || ''),
  tile: Number(layer?.tile) || 1,
  speed_x: Number(layer?.speed_x) || 0,
  speed_z: Number(layer?.speed_z) || 0,
  opacity: Number(layer?.opacity) || 0
})

@Service()
export class SkyService {
  private readonly propSvc = inject(PropService)

  readonly group = new Group()
  skybox = signal('')
  skyTop = signal(colorHexToStr(0))
  skyNorth = signal(colorHexToStr(0))
  skyEast = signal(colorHexToStr(0))
  skySouth = signal(colorHexToStr(0))
  skyWest = signal(colorHexToStr(0))
  skyBottom = signal(colorHexToStr(0))
  clouds = signal<CloudLayer[]>([
    defaultCloudLayer(),
    defaultCloudLayer(),
    defaultCloudLayer()
  ])

  private readonly skyNode = new Group()
  private octMesh: Mesh | null = null
  private readonly cloudGeometry = this.createCloudDomeGeometry()
  private readonly cloudsGroup = new Group()
  private readonly cloudMeshes: Mesh[] = []

  constructor() {
    this.group.scale.set(500, 500, 500)
    this.group.name = 'skybox'
    this.group.add(this.skyNode, this.cloudsGroup)

    for (let i = 0; i < 3; i++) {
      const mat = new MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        vertexColors: true
      })
      const mesh = new Mesh(this.cloudGeometry, mat)
      mesh.position.y = (2 - i) * 0.01
      mesh.renderOrder = -4 + i
      mesh.visible = false
      this.cloudMeshes.push(mesh)
      this.cloudsGroup.add(mesh)
    }

    effect(() => {
      // Track world path to reload the skybox when two worlds share the same skybox name on different paths
      this.propSvc.path()
      this.createSkybox(this.skybox(), {
        top: hexToRgb(colorStrToHex(this.skyTop())),
        north: hexToRgb(colorStrToHex(this.skyNorth())),
        east: hexToRgb(colorStrToHex(this.skyEast())),
        south: hexToRgb(colorStrToHex(this.skySouth())),
        west: hexToRgb(colorStrToHex(this.skyWest())),
        bottom: hexToRgb(colorStrToHex(this.skyBottom()))
      })
    })

    effect(() => {
      this.updateClouds(this.clouds(), this.propSvc.path())
    })
  }

  setSkybox(sky: SkyData) {
    this.skybox.set(sky.skybox)
    this.skyTop.set(colorHexToStr(rgbToHex(...sky.top_color)))
    this.skyNorth.set(colorHexToStr(rgbToHex(...sky.north_color)))
    this.skyEast.set(colorHexToStr(rgbToHex(...sky.east_color)))
    this.skySouth.set(colorHexToStr(rgbToHex(...sky.south_color)))
    this.skyWest.set(colorHexToStr(rgbToHex(...sky.west_color)))
    this.skyBottom.set(colorHexToStr(rgbToHex(...sky.bottom_color)))
    this.clouds.set([
      defaultCloudLayer(sky.clouds?.layer1),
      defaultCloudLayer(sky.clouds?.layer2),
      defaultCloudLayer(sky.clouds?.layer3)
    ])
  }

  reset() {
    this.setSkybox({
      skybox: '',
      top_color: [0, 0, 0],
      north_color: [0, 0, 0],
      east_color: [0, 0, 0],
      south_color: [0, 0, 0],
      west_color: [0, 0, 0],
      bottom_color: [0, 0, 0]
    })
  }

  updateCloudLayer(index: number, patch: Partial<CloudLayer>) {
    this.clouds.update((layers) =>
      layers.map((layer, i) => (i === index ? {...layer, ...patch} : layer))
    )
  }

  animateClouds(delta: number) {
    const dt = delta * 0.01
    for (const mesh of this.cloudMeshes) {
      if (!mesh.visible) {
        continue
      }
      const mat = mesh.material as MeshBasicMaterial
      const {speedX, speedZ} = mesh.userData
      if (mat.map) {
        mat.map.offset.x = (mat.map.offset.x + speedX * dt) % 1
        mat.map.offset.y = (mat.map.offset.y + speedZ * dt) % 1
      }
      if (mat.alphaMap) {
        mat.alphaMap.offset.x = (mat.alphaMap.offset.x + speedX * dt) % 1
        mat.alphaMap.offset.y = (mat.alphaMap.offset.y + speedZ * dt) % 1
      }
    }
  }

  private createSkybox(
    skybox: string,
    skyColors: {
      top: [number, number, number]
      north: [number, number, number]
      east: [number, number, number]
      south: [number, number, number]
      west: [number, number, number]
      bottom: [number, number, number]
    } = {
      top: [0, 0, 0],
      north: [0, 0, 0],
      east: [0, 0, 0],
      south: [0, 0, 0],
      west: [0, 0, 0],
      bottom: [0, 0, 0]
    }
  ) {
    const skyboxGroup = new Group()
    const octGeom = new BufferGeometry()

    // 6 vertices to make an octahedron
    // prettier-ignore
    const positions = [
           0,  0,  1, // north vertex (0)
          -1,  0,  0, // east vertex (1)
           0,  0, -1, // south vertex (2)
           1,  0,  0, // west vertex (3)
           0,  1,  0, // top vertex (4)
           0, -1,  0  // bottom vertex (5)
        ]

    const tmpColor = new Color()
    const colors = ['north', 'east', 'south', 'west', 'top', 'bottom'].flatMap(
      (attr) => {
        const [r, g, b] = skyColors[attr]
        tmpColor.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace)
        return [tmpColor.r, tmpColor.g, tmpColor.b]
      }
    )

    octGeom.setAttribute(
      'position',
      new BufferAttribute(new Float32Array(positions), 3)
    )
    octGeom.setAttribute(
      'color',
      new BufferAttribute(new Float32Array(colors), 3)
    )

    // 8 triangle faces to make an octahedron
    // prettier-ignore
    octGeom.setIndex([
          4, 0, 1, // top north-east face
          4, 1, 2, // top south-east face
          4, 2, 3, // top south-west face
          4, 3, 0, // top north-west face
          5, 1, 0, // bottom north-east face
          5, 2, 1, // bottom south-east face
          5, 3, 2, // bottom south-west face
          5, 0, 3  // bottom north-west face
        ])

    octGeom.addGroup(0, octGeom.getIndex()!.count, 0)
    const octMesh = new Mesh(octGeom, [
      new MeshBasicMaterial({vertexColors: true, depthWrite: false, fog: false})
    ])
    octMesh.renderOrder = -6
    skyboxGroup.add(octMesh)

    if (this.octMesh != null) {
      this.octMesh.geometry.dispose()
      const mats = Array.isArray(this.octMesh.material)
        ? this.octMesh.material
        : [this.octMesh.material]
      for (const m of mats) {
        m.dispose()
      }
    }
    this.octMesh = octMesh
    this.skyNode.clear()
    this.skyNode.add(skyboxGroup)

    if (skybox) {
      this.propSvc.loadModel(skybox, true).subscribe((s) => {
        if (skyboxGroup.parent !== this.skyNode) {
          return
        }
        const skyboxRwx = s.clone()
        const center = new Box3()
          .setFromObject(skyboxRwx)
          .getCenter(new Vector3())
        skyboxRwx.position.set(0, -center.y, 0)
        skyboxRwx.traverse((child) => {
          child.renderOrder = -5
        })
        skyboxGroup.add(skyboxRwx)
      })
    }
  }

  private createCloudDomeGeometry(): BufferGeometry {
    const geom = new PlaneGeometry(1.8, 1.8, 12, 12)
    geom.rotateX(Math.PI / 2)
    const pos = geom.getAttribute('position')
    const colors = new Float32Array(pos.count * 4)
    for (let i = 0; i < pos.count; i++) {
      const r = Math.min(Math.hypot(pos.getX(i), pos.getZ(i)) / 0.9, 1)
      pos.setY(i, 0.02 + 0.22 * (1 - r * r))
      const fade = r <= 0.6 ? 1 : (1 - r) / 0.4
      colors.set([1, 1, 1, fade * fade], i * 4)
    }
    geom.setAttribute('color', new BufferAttribute(colors, 4))
    return geom
  }

  private updateClouds(layers: CloudLayer[], path: string) {
    const mgr = this.propSvc.rwxMaterialManager
    const resFolder = path ? `${path}/textures` : mgr.folder

    this.cloudMeshes.forEach((mesh, i) => {
      const layer = layers[i]
      const mat = mesh.material as MeshBasicMaterial
      mesh.visible = Boolean(path && layer?.texture && layer.opacity > 0)
      if (!mesh.visible) {
        mesh.userData.texKey = ''
        mat.map?.dispose()
        mat.alphaMap?.dispose()
        mat.map = mat.alphaMap = null
        mat.needsUpdate = true
        return
      }

      const tile = layer.tile > 0 ? layer.tile : 1
      mesh.userData.tile = tile
      mesh.userData.speedX = Number.isFinite(layer.speed_x) ? layer.speed_x : 0
      mesh.userData.speedZ = Number.isFinite(layer.speed_z) ? layer.speed_z : 0
      mat.opacity = Math.max(0, Math.min(255, layer.opacity)) / 255

      const texKey = `${resFolder}|${layer.texture}|${layer.mask}`
      if (mesh.userData.texKey === texKey) {
        mat.map?.repeat.set(tile, tile)
        mat.alphaMap?.repeat.set(tile, tile)
        return
      }

      mesh.userData.texKey = texKey
      mat.map?.dispose()
      mat.alphaMap?.dispose()
      mat.map = mat.alphaMap = null
      mat.needsUpdate = true

      const tmp: {
        map: Texture | null
        alphaMap: Texture | null
        userData: {rwx: Record<string, unknown>}
      } = {map: null, alphaMap: null, userData: {rwx: {}}}
      const promises: Promise<Texture | null>[] = []
      applyTextureToMat(tmp, resFolder, layer.texture, {
        textureExtension: mgr.textureExtension,
        maskName: layer.mask || null,
        maskExtension: mgr.maskExtension,
        fflate: mgr.fflate,
        loadingPromises: promises,
        alphaTest: 0,
        allowURLs: false,
        textureMap: mgr.textureMap
      })
      Promise.all(promises).then(() => {
        if (mesh.userData.texKey !== texKey) return
        const t = mesh.userData.tile as number
        for (const k of ['map', 'alphaMap'] as const) {
          if (tmp[k]) {
            mat[k] = tmp[k].clone()
            mat[k].repeat.set(t, t)
            mat[k].needsUpdate = true
          }
        }
        mat.needsUpdate = true
      })
    })
  }
}
