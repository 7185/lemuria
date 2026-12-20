import type {ActionTrigger, ParsedActionCommand} from '@lemuria/action-parser'
import type {Observable, Subscription} from 'rxjs'
import type {
  Group,
  LineBasicMaterial,
  Material,
  MeshPhongMaterial,
  Object3D,
  Vector3
} from 'three'
import {inject, Service} from '@angular/core'
import {
  cloneMaterialWithTexture,
  pictureTag as PICTURE_TAG,
  signTag as SIGN_TAG
} from '@lemuria/rwx-loader'
import {forkJoin, interval, of, Subject, take, tap} from 'rxjs'
import {
  AdditiveBlending,
  LineSegments,
  Mesh,
  RepeatWrapping,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture
} from 'three'
import {AudioService} from '../engine/audio.service'
import {TeleportService} from '../engine/teleport.service'
import {COLORS} from '../utils/constants'
import {
  disposeMaterial,
  getObjectsByUserData,
  hasClumpTag
} from '../utils/three'
import {posToStringYaw, rgbToHex, stripExt} from '../utils/utils'
import {WorkerService} from '../worker/worker.service'
import {MediaProxyService} from './media-proxy.service'
import {PropService} from './prop.service'

const triggers: ActionTrigger[] = ['activate', 'adone', 'bump', 'create']
const DUMMY_ANIMATIONS = new Set(['', '.', '#', '*'])
const DEFAULT_ANIMATE_DELAY = 100
const commandPriority: Partial<
  Record<ParsedActionCommand['commandType'], number>
> = {
  name: 0,
  light: 1,
  texture: 1,
  corona: 3,
  picture: 3,
  sign: 3
}

type AnimateCommand = Extract<ParsedActionCommand, {commandType: 'animate'}>

interface AnimateState {
  animation: string
  singleTexture: boolean
  mask: boolean
  tag?: string
  frameDelay: number
  frameList: number[]
}

@Service()
export class PropActionService {
  propUpdated = new Subject<Group>()
  private readonly teleportSvc = inject(TeleportService)
  private readonly audioSvc = inject(AudioService)
  private readonly propSvc = inject(PropService)
  private readonly mediaProxy = inject(MediaProxyService)
  private readonly workerSvc = inject(WorkerService)
  private readonly animateSubs = new Map<Group, Subscription>()

  /**
   * Called whenever the prop chunk is no longer visible
   * @param prop
   */
  hideProp(prop: Group) {
    this.animateStop(prop)
    if (prop.userData.light != null) {
      delete prop.userData.light
    }
    if (prop.userData.name != null) {
      delete prop.userData.name
    }
  }

  disposeProp(prop: Group) {
    this.hideProp(prop)
    prop.traverse((child: Object3D) => {
      if (
        child instanceof Mesh ||
        child instanceof LineSegments ||
        child instanceof Sprite
      ) {
        const mats = Array.isArray(child.material)
          ? child.material
          : [child.material]
        for (const m of mats) {
          this.disposePropMaterial(m)
        }
      }
    })
  }

  stopAllAnimations() {
    for (const sub of this.animateSubs.values()) {
      sub.unsubscribe()
    }
    this.animateSubs.clear()
  }

  /**
   * Called on every prop whenever their chunk becomes visible
   * @param prop
   */
  showProp(prop: Group) {
    this.triggerAction(prop, 'create')
  }

  /**
   * Called once a prop is clicked
   * @param prop
   */
  clickProp(prop: Group) {
    this.triggerAction(prop, 'activate')
  }

  /**
   * Called once a prop is bumped by the player
   * @param prop
   */
  bumpProp(prop: Group) {
    this.triggerAction(prop, 'bump')
  }

  async parseActions(prop: Group) {
    this.resetActions(prop)
    try {
      const parsedActions = await this.workerSvc.parseAction(prop.userData.act)
      for (const [trigger, commands] of Object.entries(parsedActions)) {
        if (commands?.length) {
          prop.userData[trigger] = [...commands].sort(
            (a, b) =>
              (commandPriority[a.commandType] ?? 2) -
              (commandPriority[b.commandType] ?? 2)
          )
        }
      }
    } catch (error) {
      console.error('Error parsing actions:', error)
    }
  }

  private resetActions(prop: Group) {
    triggers.forEach((trigger) => {
      if (Object.prototype.hasOwnProperty.call(prop.userData, trigger)) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete prop.userData[trigger]
      }
    })
    const resetVisible = Boolean(prop.userData.notVisible)
    prop.userData.notSolid = false
    prop.userData.notVisible = false
    prop.traverse((child: Object3D) => {
      if (!(child instanceof Mesh || child instanceof LineSegments)) {
        return
      }
      if (resetVisible) {
        child.layers.set(0)
      }
      if (child.userData.origMaterial == null) {
        return
      }
      const currentMats = Array.isArray(child.material)
        ? child.material
        : [child.material]
      currentMats.forEach((m) => this.disposePropMaterial(m))
      const orig = child.userData.origMaterial
      child.material = Array.isArray(orig) ? [...orig] : orig
      delete child.userData.origMaterial
    })
    const corona = prop.userData.coronaObj as Sprite | undefined
    if (corona != null) {
      corona.removeFromParent()
      disposeMaterial(corona.material, true)
      delete prop.userData.coronaObj
    }
    this.animateStop(prop)
    delete prop.userData.animate
    delete prop.userData.animation
    delete prop.userData.corona
    delete prop.userData.light
    delete prop.userData.name
    delete prop.userData.sound
    delete prop.userData.texturing
  }

  private disposePropMaterial(mat: Material) {
    if (!mat.userData.owned) {
      return
    }
    if ('map' in mat && mat.map instanceof Texture) {
      this.propSvc.rwxMaterialManager.unregisterAnimatedTexture(mat.map)
    }
    disposeMaterial(mat, true)
  }

  private saveOrigMaterial(child: Mesh | LineSegments) {
    if (child.userData.origMaterial != null) {
      return
    }
    child.userData.origMaterial = Array.isArray(child.material)
      ? [...child.material]
      : child.material
  }

  private applyToTargets(
    prop: Group,
    targetName: string | undefined,
    callback: (target: Group) => void
  ) {
    if (targetName == null) {
      callback(prop)
      return
    }
    getObjectsByUserData(
      prop.parent!.parent!.parent!,
      'name',
      targetName
    ).forEach((child) => {
      callback(child as Group)
      this.propUpdated.next(child as Group)
    })
  }

  /**
   * Execute commands for the provided trigger
   * @param prop
   * @param trigger
   */
  triggerAction(prop: Group, trigger: ActionTrigger) {
    const commands = prop.userData[trigger] as ParsedActionCommand[] | undefined
    // A prop with no parent means it's being deleted
    if (commands == null || prop.parent == null) {
      return
    }
    const allowNav = trigger !== 'create' && trigger !== 'adone'

    for (const cmd of commands) {
      switch (cmd.commandType) {
        case 'name':
          prop.userData.name = cmd.targetName
          break
        case 'animate': {
          const targetName =
            cmd.targetName === 'me' ? undefined : cmd.targetName
          this.applyToTargets(prop, targetName, (target) => {
            this.setupAnimate(target, cmd)
          })
          break
        }
        case 'astart':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            this.animateStart(target, cmd.loop ?? false)
          })
          break
        case 'astop':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            this.animateStop(target)
          })
          break
        case 'solid':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            const notSolid = !cmd.value
            if (Boolean(target.userData.notSolid) !== notSolid) {
              target.userData.notSolid = notSolid
              if (target.parent?.parent?.visible) {
                target.parent.userData.bvhUpdate?.next()
              }
            }
          })
          break
        case 'visible':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.notVisible = !cmd.value
            const layer = target.userData.notVisible ? 1 : 0
            target.traverse((child: Object3D) => {
              if (child instanceof Mesh || child instanceof LineSegments) {
                child.layers.set(layer)
              }
            })
          })
          break
        case 'color':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            this.applyTexture(target, null, null, null, cmd.color)
          })
          break
        case 'texture':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.texturing = this.applyTexture(
              target,
              stripExt(cmd.texture),
              cmd.mask != null ? stripExt(cmd.mask) : null,
              cmd.tag
            )
          })
          break
        case 'picture':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            ;(target.userData.texturing ?? of(null)).subscribe(() =>
              this.makePicture(target, cmd.resource)
            )
          })
          break
        case 'sign':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            ;(target.userData.texturing ?? of(null)).subscribe(() =>
              this.makeSign(target, cmd.text, cmd.color, cmd.bcolor)
            )
          })
          break
        case 'noise':
          this.makeNoise(prop, cmd.resource)
          break
        case 'sound':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.sound = cmd.resource
          })
          break
        case 'light':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.light = {
              color: cmd.color
                ? rgbToHex(cmd.color.r, cmd.color.g, cmd.color.b)
                : COLORS.white,
              brightness: cmd.brightness,
              radius: cmd.radius,
              fx: cmd.fx
            }
          })
          break
        case 'corona':
          // Runs after light via commandPriority
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.corona = {texture: cmd.resource, size: cmd.size}
            this.makeCorona(target)
          })
          break
        case 'url':
          if (allowNav) {
            this.openUrl(cmd.resource)
          }
          break
        case 'move':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.animation = target.userData.animation || {}
            target.userData.animation.move = {
              distance: {...cmd.distance},
              time: cmd.time || 1,
              loop: cmd.loop || false,
              reset: cmd.reset || false,
              wait: cmd.wait || 0,
              waiting: 0,
              completion: 0,
              direction: 1
            }
            // Reset on show
            target.position
              .copy(target.userData.posOrig)
              .sub(target.parent.parent.position)
          })
          break
        case 'rotate':
          this.applyToTargets(prop, cmd.targetName, (target) => {
            target.userData.animation = target.userData.animation || {}
            target.userData.animation.rotate = {
              speed: {...cmd.speed},
              time: cmd.time || null,
              loop: cmd.loop || false,
              reset: cmd.reset || false,
              wait: cmd.wait || 0,
              waiting: 0,
              completion: 0,
              direction: 1
            }
            // Reset on show
            target.rotation.copy(target.userData.rotOrig)
          })
          break
        default:
          break
      }
    }
  }

  triggerNavigation(
    prop: Group,
    trigger: ActionTrigger,
    playerPosition: Vector3,
    playerYaw: number
  ): boolean {
    const commands = prop.userData[trigger] as ParsedActionCommand[] | undefined
    if (commands == null) {
      return false
    }
    const nav =
      commands.find((c) => c.commandType === 'teleport') ??
      commands.find((c) => c.commandType === 'warp')
    if (nav == null) {
      return false
    }
    this.teleportPlayer(
      {
        ...nav.coordinates,
        worldName: nav.commandType === 'teleport' ? nav.worldName : undefined
      },
      playerPosition,
      playerYaw,
      nav.commandType === 'warp'
    )
    return true
  }

  private setupAnimate(prop: Group, cmd: AnimateCommand) {
    this.animateStop(prop)
    const singleTexture = cmd.animation.endsWith('.')
    const animation = singleTexture ? cmd.animation.slice(0, -1) : cmd.animation
    const imageCount = Math.max(cmd.imageCount, 1)
    const frameList = cmd.frameList.length
      ? [...cmd.frameList]
      : Array.from(
          {length: cmd.frameCount || imageCount},
          (_, i) => (i % imageCount) + 1
        )
    prop.userData.animate = {
      animation,
      singleTexture,
      mask: cmd.mask,
      tag: cmd.tag,
      frameDelay: cmd.frameDelay,
      frameList
    }
    // In AW, animate starts looping automatically unless stopped by astop
    prop.userData.texturing = this.animateStart(prop, true)
  }

  private animateStart(prop: Group, loop = false): Observable<unknown> {
    const state = prop.userData.animate as AnimateState | undefined
    if (state == null || !state.frameList.length) {
      return of(null)
    }
    this.animateStop(prop)
    const initialFrameObs = this.applyAnimateFrame(prop, state, 0)
    if (loop && state.frameList.length <= 1) {
      return initialFrameObs
    }
    const delay =
      state.frameDelay > 0 ? state.frameDelay : DEFAULT_ANIMATE_DELAY
    const ticksObs = loop
      ? interval(delay)
      : interval(delay).pipe(
          take(state.frameList.length),
          tap({
            complete: () => {
              this.animateSubs.delete(prop)
              if (prop.parent != null && prop.userData.animate === state) {
                this.triggerAction(prop, 'adone')
                this.propUpdated.next(prop)
              }
            }
          })
        )
    this.animateSubs.set(
      prop,
      ticksObs.subscribe((tick) => {
        if (prop.parent == null || prop.userData.animate !== state) {
          this.animateStop(prop)
          return
        }
        const nextStep = loop ? (tick + 1) % state.frameList.length : tick + 1
        if (nextStep < state.frameList.length) {
          this.applyAnimateFrame(prop, state, nextStep)
        }
      })
    )
    return initialFrameObs
  }

  private animateStop(prop: Group) {
    this.animateSubs.get(prop)?.unsubscribe()
    this.animateSubs.delete(prop)
  }

  private applyAnimateFrame(
    prop: Group,
    state: AnimateState,
    step: number
  ): Observable<unknown> {
    const frame = state.frameList[step]
    if (
      prop.parent == null ||
      frame == null ||
      DUMMY_ANIMATIONS.has(state.animation)
    ) {
      return of(null)
    }
    const textureName = state.singleTexture
      ? state.animation
      : `${state.animation}${frame}`
    const maskName = state.mask ? `${textureName}m` : null
    return this.applyTexture(prop, textureName, maskName, state.tag ?? null)
  }

  /**
   * Try to load a picture to apply
   * @param prop Prop
   * @param url Url string from parsed action
   */
  private makePicture(prop: Group, url: string) {
    if (!this.hasTaggedMaterial(prop, PICTURE_TAG)) {
      return
    }
    this.mediaProxy.loadImage(
      url,
      this.propSvc.resPath,
      (picture) => this.pictureToProp(prop, picture),
      prop.userData.date
    )
  }

  private cloneRwxMaterial(prev: MeshPhongMaterial, map: Texture) {
    const mat = cloneMaterialWithTexture(prev, map)
    mat.userData.owned = true
    return mat
  }

  private replaceTaggedMaterials(
    prop: Group,
    tag: number,
    buildMaterial: (
      prev: MeshPhongMaterial
    ) => MeshPhongMaterial | null | Promise<MeshPhongMaterial | null>
  ) {
    prop.traverse(async (child: Object3D) => {
      if (!(child instanceof Mesh)) {
        return
      }
      const indices = child.userData.taggedMaterials?.[tag]
      if (!indices?.length) {
        return
      }
      this.saveOrigMaterial(child)
      const newMaterials = [...child.material]
      for (const i of indices) {
        const prev = child.material[i]
        if (prev.userData.rwx?.material == null) {
          continue
        }
        const mat = await buildMaterial(prev)
        if (mat == null) {
          continue
        }
        if (prop.parent == null) {
          this.disposePropMaterial(mat)
          return
        }
        this.disposePropMaterial(prev)
        newMaterials[i] = mat
      }
      child.material = newMaterials
    })
  }

  /**
   * Applies a picture texture to a prop
   * @param prop Prop
   * @param bitmap Image
   */
  private pictureToProp(prop: Group, bitmap: ImageBitmap) {
    if (prop.parent == null) {
      return
    }
    const picture = new Texture(bitmap)
    picture.colorSpace = SRGBColorSpace
    picture.wrapS = picture.wrapT = RepeatWrapping
    picture.needsUpdate = true
    this.propSvc.rwxMaterialManager.registerAnimatedTexture(
      picture,
      bitmap.width,
      bitmap.height
    )

    this.replaceTaggedMaterials(prop, PICTURE_TAG, (prev) =>
      this.cloneRwxMaterial(prev, picture)
    )
  }

  private makeSign(
    prop: Group,
    text: string,
    color: {r: number; g: number; b: number},
    bcolor: {r: number; g: number; b: number}
  ) {
    if (!this.hasTaggedMaterial(prop, SIGN_TAG)) {
      return
    }

    text ??= prop.userData.desc ?? ''
    color ??= {r: 255, g: 255, b: 255}
    bcolor ??= {r: 0, g: 0, b: 255}

    this.replaceTaggedMaterials(prop, SIGN_TAG, async (prev) => {
      try {
        const bitmap = await this.workerSvc.textCanvas(
          text,
          color,
          bcolor,
          prev.userData.ratio
        )
        if (prop.parent == null) {
          bitmap.close()
          return null
        }
        const map = new Texture(bitmap)
        map.colorSpace = SRGBColorSpace
        map.needsUpdate = true
        return this.cloneRwxMaterial(prev, map)
      } catch (error) {
        console.error('Error in textCanvas:', error)
        return null
      }
    })
  }

  private applyTexture(
    prop: Group,
    textureName: string | null = null,
    maskName: string | null = null,
    tag: string | null = null,
    color: {r: number; g: number; b: number} | null = null
  ): Observable<unknown> {
    const promises: Promise<unknown>[] = []
    const tagNum = tag != null ? +tag : null
    prop.traverse((child: Object3D) => {
      if (tagNum != null && !hasClumpTag(child, prop, tagNum)) {
        return
      }
      if (child instanceof Mesh) {
        const materialPacks = (child.material as MeshPhongMaterial[]).map(
          (m) => {
            if (m.userData.rwx?.material == null) {
              return null
            }
            const newRWXMat = m.userData.rwx.material.clone()
            newRWXMat.texture = textureName
            newRWXMat.mask = maskName
            if (color != null) {
              newRWXMat.color = [color.r / 255, color.g / 255, color.b / 255]
            }
            return this.propSvc.rwxMaterialManager.getOrAddThreeMaterialPack(
              newRWXMat
            )
          }
        )
        const applyMaterials = () => {
          if (prop.parent == null) {
            return
          }
          this.saveOrigMaterial(child)
          child.material = (child.material as MeshPhongMaterial[]).map(
            (m, i) => {
              const nextMat = materialPacks[i]?.threeMat
              if (
                nextMat == null ||
                (textureName != null && nextMat.map == null)
              ) {
                return m
              }
              if (m !== nextMat) {
                this.disposePropMaterial(m)
              }
              return nextMat
            }
          )
        }
        const pending = materialPacks.flatMap((p) => p?.loadingPromises ?? [])
        if (
          textureName != null &&
          pending.length &&
          materialPacks.some((p) => p != null && p.threeMat.map == null)
        ) {
          promises.push(Promise.all(pending).then(applyMaterials))
        } else {
          applyMaterials()
        }
      } else if (child instanceof LineSegments && color != null) {
        this.saveOrigMaterial(child)
        const prevMat = child.material as LineBasicMaterial
        const mat = prevMat.clone()
        mat.userData = {...prevMat.userData, owned: true}
        mat.color.setRGB(color.r / 255, color.g / 255, color.b / 255)
        child.material = mat
        this.disposePropMaterial(prevMat)
      }
    })
    return promises.length ? forkJoin(promises) : of(null)
  }

  private makeCorona(prop: Group) {
    // Create only once
    if (
      prop.userData.corona.texture == null ||
      prop.userData.coronaObj != null
    ) {
      return
    }

    const textureName = `${prop.userData.corona.texture}${
      prop.userData.corona.texture.endsWith('.jpg') ? '' : '.jpg'
    }`
    const size = prop.userData.corona?.size / 100 || 1
    const color = prop.userData.light?.color ?? COLORS.white
    this.mediaProxy.loadImage(textureName, this.propSvc.resPath, (bitmap) => {
      if (
        prop.parent == null ||
        prop.userData.corona == null ||
        prop.userData.coronaObj != null
      ) {
        return
      }
      const texture = new Texture(bitmap)
      texture.colorSpace = SRGBColorSpace
      texture.needsUpdate = true
      const corona = new Sprite(
        new SpriteMaterial({
          map: texture,
          alphaMap: texture,
          color: color,
          blending: AdditiveBlending,
          sizeAttenuation: false,
          depthTest: false,
          depthWrite: false,
          userData: {owned: true}
        })
      )
      corona.name = 'corona'
      corona.visible = false
      corona.scale.set(size, size, size)
      corona.position.set(
        prop.userData.boxCenter.x,
        prop.userData.boxCenter.y,
        prop.userData.boxCenter.z
      )
      prop.userData.coronaObj = corona
      prop.add(corona)
    })
  }

  private makeNoise(prop: Group, url: string) {
    this.mediaProxy.loadAudio(
      url,
      this.propSvc.audioPath,
      (noise) => this.audioSvc.playNoise(noise),
      prop.userData.date
    )
  }

  makeSound(prop: Group, url: string, volume: number) {
    if (this.audioSvc.bgUrl === prop.userData.sound) {
      // Sound didn't change, don't load it again
      this.audioSvc.setSoundVolume(volume)
      return
    }
    // This sound might not be working, but we still store it to keep track of it
    this.audioSvc.bgUrl = prop.userData.sound
    this.mediaProxy.loadAudio(
      url,
      this.propSvc.audioPath,
      (sound) => {
        if (this.audioSvc.bgUrl === prop.userData.sound) {
          this.audioSvc.playSound(sound, volume)
        }
      },
      prop.userData.date
    )
  }

  private openUrl(url: string) {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return
    }
    Object.assign(document.createElement('a'), {
      target: '_blank',
      rel: 'noopener noreferrer',
      href: parsed.toString()
    }).click()
  }

  private hasTaggedMaterial(prop: Group, tag: string | number) {
    let hasTag = false
    prop.traverse((child: Object3D) => {
      if (hasTag) {
        return
      }
      if (child instanceof Mesh && child.userData.taggedMaterials?.[tag]) {
        hasTag = true
      }
    })
    return hasTag
  }

  /**
   * Teleport the player according to the teleport data
   * @param teleport Parsed teleport data
   * @param playerPosition Current player position
   * @param playerYaw Current player yaw
   * @param warp Warp enabled
   * @returns
   */
  teleportPlayer(
    teleport: {
      type?: string
      worldName?: string
      direction?: number
      altitude?: number
      ew?: number
      ns?: number
      x?: number
      y?: number
    },
    playerPosition: Vector3,
    playerYaw: number,
    warp = false
  ) {
    if (teleport.type == null) {
      // No coords, send user to world entry point
      this.teleportSvc.teleport.set({
        world: teleport.worldName ?? null,
        position: null,
        isNew: true,
        warp
      })
      return
    }

    let newX: number, newY: number, newZ: number
    let newYaw = teleport?.direction || 0

    if (teleport.type === 'absolute') {
      newX = teleport.ew * -10
      newY = (teleport.altitude ?? 0) * 10
      newZ = teleport.ns * 10
    } else {
      newYaw += playerYaw
      newX = playerPosition.x + teleport.x * -10
      newY = playerPosition.y + (teleport.altitude ?? 0) * 10
      newZ = playerPosition.z + teleport.y * 10
    }
    this.teleportSvc.teleport.set({
      world: teleport.worldName ?? null,
      // Don't send 0 if coordinates are null (world entry point)
      position: posToStringYaw({x: newX, y: newY, z: newZ}, newYaw),
      isNew: true,
      warp
    })
  }
}
