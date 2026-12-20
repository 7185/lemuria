import {effect, Service, signal} from '@angular/core'
import {
  AmbientLight,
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
  private readonly nearestLights: {
    dist: number
    obj: Group | null
    x: number
    y: number
    z: number
  }[] = []
  private readonly tmpObjPos = new Vector3()

  constructor() {
    this.light = new AmbientLight(COLORS.white, 2.5)

    this.dirLightTargetObj = new Object3D()
    this.dirLightTargetObj.position.set(-80, -50, -20)

    this.dirLight = new DirectionalLight(COLORS.white, 2)
    this.dirLight.name = 'dirLight'
    this.dirLight.position.set(0, 0, 0)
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
    this.light.color.setHex(color)
  }

  get dirLightColor(): number {
    return this.dirLight.color.getHex()
  }

  set dirLightColor(color: number) {
    this.dirLight.color.setHex(color)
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

  updatePointLights(playerPos: Vector3, litObjects: Set<Group>) {
    if (this.pointLights.length === 0) {
      return
    }
    for (const slot of this.nearestLights) {
      if (slot.obj?.userData.coronaObj != null) {
        slot.obj.userData.coronaObj.material.opacity = 1
      }
      slot.obj = null
    }
    if (litObjects.size === 0) {
      for (const light of this.pointLights) {
        if (light.intensity !== 0) {
          light.intensity = 0
        }
      }
      return
    }

    const maxLights = this.pointLights.length
    let count = 0
    for (const obj of litObjects) {
      this.tmpObjPos.copy(obj.position).add(obj.parent!.parent!.position)
      const dist = playerPos.distanceToSquared(this.tmpObjPos)
      if (count === maxLights && dist >= this.nearestLights[count - 1].dist) {
        continue
      }
      let pos = count < maxLights ? count++ : maxLights - 1
      while (pos > 0 && dist < this.nearestLights[pos - 1].dist) {
        const dst = this.nearestLights[pos]
        const src = this.nearestLights[pos - 1]
        dst.dist = src.dist
        dst.obj = src.obj
        dst.x = src.x
        dst.y = src.y
        dst.z = src.z
        pos--
      }
      const slot = this.nearestLights[pos]
      slot.dist = dist
      slot.obj = obj
      slot.x = this.tmpObjPos.x
      slot.y = this.tmpObjPos.y
      slot.z = this.tmpObjPos.z
    }

    const now = Date.now()
    for (let i = 0; i < maxLights; i++) {
      const light = this.pointLights[i]
      if (i >= count) {
        if (light.intensity !== 0) {
          light.intensity = 0
        }
        continue
      }
      const prop = this.nearestLights[i]
      const fxFn = lightFxMap[prop.obj!.userData.light?.fx]
      const fx = fxFn ? fxFn(now, Math.random()) : 1
      if (prop.obj!.userData.coronaObj?.visible) {
        prop.obj!.userData.coronaObj.material.opacity = fx
      }
      light.position.set(prop.x, prop.y, prop.z)
      light.color.set(prop.obj!.userData.light?.color ?? COLORS.white)
      light.intensity = 2.5 * fx * (prop.obj!.userData.light?.brightness ?? 0.5)
      light.distance = prop.obj!.userData.light?.radius ?? 10
    }
  }

  private refreshLights(length: number) {
    while (this.pointLights.length > length) {
      const light = this.pointLights.pop()!
      light.parent?.remove(light)
      light.dispose()
      this.nearestLights.pop()
    }
    while (this.pointLights.length < length) {
      const light = new PointLight(COLORS.white, 0, 0.01, 0.2)
      this.pointLights.push(light)
      this.group.add(light)
      this.nearestLights.push({dist: 0, obj: null, x: 0, y: 0, z: 0})
    }
  }
}
