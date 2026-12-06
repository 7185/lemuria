import type {Vector3Like} from 'three'
import {effect, Service, signal} from '@angular/core'
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  Group,
  Object3D,
  PointLight,
  Vector3
} from 'three'
import {COLORS} from '../utils/constants'
import {rgbToHex} from '../utils/utils'

export interface LightData {
  amb_color: [number, number, number]
  dir_color: [number, number, number]
  dir: {x: number; y: number; z: number}
  fog: {
    enabled: boolean
    min: number
    max: number
    color: [number, number, number]
  }
}

const lightFxMap: Record<string, (now: number, rnd: number) => number> = {
  fire: (_, rnd) => rnd * 0.4 + 0.8,
  pulse: (now) => Math.sin(((now / 1000) % 1) * Math.PI),
  flash: (_, rnd) => +(rnd <= 0.02),
  flicker: (_, rnd) => +(rnd > 0.02)
}

@Service()
export class LightingService {
  readonly group = new Group()
  readonly fog = new Fog(0, 0, 10000)
  maxLights = signal(6)
  worldFog = signal({color: COLORS.navy, near: 0, far: 120, enabled: false})
  waterFog = signal({color: COLORS.cyan, far: 120, enabled: false})

  private readonly light: AmbientLight
  private readonly dirLight: DirectionalLight
  private readonly dirLightTargetObj: Object3D
  private readonly pointLights: PointLight[] = []
  private readonly tmpObjPos = new Vector3()

  constructor() {
    this.light = new AmbientLight(COLORS.white, 2.5)
    this.light.position.setZ(100)

    this.dirLightTargetObj = new Object3D()
    this.dirLightTargetObj.position.set(-80, -50, -20)

    this.dirLight = new DirectionalLight(COLORS.white, 2)
    this.dirLight.name = 'dirLight'
    this.dirLight.shadow.camera.left = 100
    this.dirLight.shadow.camera.right = -100
    this.dirLight.shadow.camera.top = 100
    this.dirLight.shadow.camera.bottom = -100
    this.dirLight.shadow.mapSize.width = 2048
    this.dirLight.shadow.mapSize.height = 2048
    this.dirLight.target = this.dirLightTargetObj

    this.group.add(this.light, this.dirLightTargetObj, this.dirLight)
    this.refreshLights(this.maxLights())
    effect(() => this.refreshLights(this.maxLights()))
    effect(() => {
      const water = this.waterFog()
      const world = this.worldFog()
      if (water.enabled) {
        this.fog.color.setHex(water.color)
        this.fog.near = 0
        this.fog.far = water.far
      } else if (world.enabled) {
        this.fog.color.setHex(world.color)
        this.fog.near = world.near
        this.fog.far = world.far
      } else {
        this.fog.near = 0
        this.fog.far = 10000
      }
    })
  }

  get ambLightColor(): number {
    return this.light.color.getHex()
  }

  set ambLightColor(color: number) {
    this.light.color = new Color(color)
  }

  get dirLightColor(): number {
    return this.dirLight.color.getHex()
  }

  set dirLightColor(color: number) {
    this.dirLight.color = new Color(color)
  }

  get dirLightTarget(): number[] {
    return this.dirLightTargetObj.position.toArray()
  }

  set dirLightTarget(position: number[]) {
    this.dirLightTargetObj.position.set(position[0], position[1], position[2])
  }

  setLighting(light: LightData) {
    this.ambLightColor = rgbToHex(...light.amb_color)
    this.dirLightColor = rgbToHex(...light.dir_color)
    this.dirLightTarget = [
      light.dir.x * 100,
      light.dir.y * 100,
      light.dir.z * 100
    ]
    this.worldFog.set({
      color: rgbToHex(...light.fog.color),
      near: light.fog.min,
      far: light.fog.max,
      enabled: light.fog.enabled
    })
  }

  reset() {
    this.worldFog.set({color: COLORS.navy, near: 0, far: 120, enabled: false})
    this.waterFog.set({color: COLORS.cyan, far: 120, enabled: false})
  }

  updateDirLight(playerPos: Vector3Like) {
    this.dirLight.position.set(
      -50 + playerPos.x,
      80 + playerPos.y,
      10 + playerPos.z
    )
  }

  updatePointLights(playerPos: Vector3, litObjects: Iterable<Group>) {
    const seen: {dist: number; obj: Group; pos: Vector3Like}[] = []
    for (const obj of litObjects) {
      this.tmpObjPos.copy(obj.position).add(obj.parent!.parent!.position)
      seen.push({
        dist: playerPos.distanceToSquared(this.tmpObjPos),
        obj,
        pos: {x: this.tmpObjPos.x, y: this.tmpObjPos.y, z: this.tmpObjPos.z}
      })
    }

    seen.sort((a, b) => a.dist - b.dist)
    const toLit = seen.slice(0, this.pointLights.length)

    const now = Date.now()
    this.pointLights.forEach((light, index) => {
      light.position.set(0, 0, 0)
      light.intensity = 0
      light.decay = 0.2
      light.distance = 0.01
      light.color.set(COLORS.white)
      light.castShadow = false

      const prop = toLit[index]
      if (prop?.obj == null) {
        return
      }
      const rnd = Math.random()
      const fxFn = lightFxMap[prop.obj.userData.light?.fx]
      const fx = fxFn ? fxFn(now, rnd) : 1
      if (prop.obj.userData.coronaObj?.visible) {
        prop.obj.userData.coronaObj.material.opacity = fx
      }
      light.position.set(prop.pos.x, prop.pos.y, prop.pos.z)
      light.color.set(prop.obj.userData.light?.color ?? COLORS.white)
      light.intensity = 2.5 * fx * (prop.obj.userData.light?.brightness ?? 0.5)
      light.distance = prop.obj.userData.light?.radius ?? 10
    })
  }

  private refreshLights(length: number) {
    while (this.pointLights.length > length) {
      const light = this.pointLights.pop()!
      light.parent?.remove(light)
      light.dispose()
    }
    while (this.pointLights.length < length) {
      const light = new PointLight(0, 0)
      this.pointLights.push(light)
      this.group.add(light)
    }
  }
}
