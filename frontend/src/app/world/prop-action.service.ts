import type {ActionTrigger, ParsedActionCommand} from '@lemuria/action-parser'
import type {Observable} from 'rxjs'
import type {
  LineBasicMaterial,
  Material,
  MeshPhongMaterial,
  Object3D,
  Vector3
} from 'three'
import {HttpClient} from '@angular/common/http'
import {inject, Service} from '@angular/core'
import {
  cloneMaterialWithTexture,
  pictureTag as PICTURE_TAG,
  signTag as SIGN_TAG
} from '@lemuria/rwx-loader'
import {
  catchError,
  EMPTY,
  forkJoin,
  from,
  interval,
  mergeMap,
  of,
  Subject,
  take,
  tap
} from 'rxjs'
import {
  AdditiveBlending,
  AudioLoader,
  Group,
  ImageBitmapLoader,
  LineSegments,
  Mesh,
  RepeatWrapping,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture
} from 'three'
import {environment} from '../../environments/environment'
import {AudioService} from '../engine/audio.service'
import {TeleportService} from '../engine/teleport.service'
import {SettingsService} from '../settings/settings.service'
import {COLORS} from '../utils/constants'
import {disposeMaterial, getObjectsByUserData} from '../utils/three'
import {posToStringYaw, rgbToHex, stripExt} from '../utils/utils'
import {WorkerService} from '../worker/worker.service'
import {PropService} from './prop.service'

const triggers: ActionTrigger[] = ['activate', 'adone', 'bump', 'create']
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

@Service()
export class PropActionService {
  propUpdated = new Subject<Group>()
  private audioLoader = new AudioLoader()
  private textureLoader = new ImageBitmapLoader().setOptions({
    imageOrientation: 'flipY'
  })
  private remoteUrl = /.+\..+\/.+/
  private readonly teleportSvc = inject(TeleportService)
  private readonly settings = inject(SettingsService)
  private readonly audioSvc = inject(AudioService)
  private readonly propSvc = inject(PropService)
  private readonly http = inject(HttpClient)
  private readonly workerSvc = inject(WorkerService)
  private proxyPictureQueue = new Subject<{
    prop: Group
    remote: string
    fallbackArchive: boolean
  }>()
  private archiveApiQueue = new Subject<{
    prop: Group
    url: string
    type: string
    volume?: number
  }>()
  private maxParallelApiCalls = 2

  constructor() {
    this.proxyPictureQueue
      .asObservable()
      .pipe(
        mergeMap(
          ({prop, remote, fallbackArchive}) =>
            this.loadRemotePicture(prop, remote, fallbackArchive),
          this.maxParallelApiCalls
        )
      )
      .subscribe()

    this.archiveApiQueue
      .asObservable()
      .pipe(
        mergeMap(
          (data) => this.archivedMedia(data).pipe(catchError(() => of())),
          this.maxParallelApiCalls
        )
      )
      .subscribe()
  }

  /**
   * Called whenever the prop chunk is no longer visible
   * @param prop
   */
  hideProp(prop: Group) {
    if (prop.userData.light != null) {
      delete prop.userData.light
    }
    if (prop.userData.name != null) {
      delete prop.userData.name
    }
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
            target.userData.animate = {
              ...cmd,
              targetName: targetName ?? null,
              frameList: cmd.frameList.length
                ? [...cmd.frameList]
                : Array.from({length: cmd.imageCount}, (_, i) => i + 1)
            }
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
            target.userData.notSolid = !cmd.value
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

  private animateStart(prop: Group, loop = false) {
    if (prop.userData.animate == null) {
      return
    }
    prop.userData.animateSub?.unsubscribe()
    prop.userData.animateSub = interval(prop.userData.animate.frameDelay)
      .pipe(
        take(prop.userData.animate.frameList.length),
        tap({
          complete: () => {
            if (!loop) {
              prop.userData.animateSub.unsubscribe()
              this.triggerAction(prop, 'adone')
              this.propUpdated.next(prop)
            }
          }
        })
      )
      .subscribe((frameId) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const animation = `${prop.userData.animate.animation}${frameId}`
        // Doesn't apply to all objects
        // Shouldn't do anything if the texture is not found
        // this.applyTexture(prop, animation, prop.userData.animate.mask ? `${animation}m` : null)
      })
  }

  private animateStop(prop: Group) {
    if (prop.userData.animate == null) {
      return
    }
    prop.userData.animateSub?.unsubscribe()
  }

  /**
   * Try to load a picture to apply
   * @param prop Prop
   * @param url Url string from parsed action
   * @param fallbackArchive If true and no picture is found,
   * try to look for an archived version
   */
  private makePicture(prop: Group, url: string, fallbackArchive = true) {
    if (!this.hasTaggedMaterial(prop, PICTURE_TAG)) {
      return
    }
    if (this.remoteUrl.test(url)) {
      this.proxyPictureQueue.next({prop, remote: url, fallbackArchive})
      return
    }
    this.textureLoader.load(`${this.propSvc.resPath()}/${url}`, (picture) =>
      this.pictureToProp(prop, picture)
    )
  }

  private loadRemotePicture(
    prop: Group,
    remote: string,
    fallbackArchive: boolean
  ) {
    if (prop.parent == null) {
      return EMPTY
    }
    return from(
      this.textureLoader.loadAsync(
        `${environment.url.mediaProxy}${encodeURIComponent(remote)}`
      )
    ).pipe(
      tap((picture) => this.pictureToProp(prop, picture)),
      catchError(() => {
        if (fallbackArchive && this.settings.get('archivedMedia')) {
          // Send to archive queue
          this.archiveApiQueue.next({
            prop,
            url: remote,
            type: 'picture'
          })
        }
        return EMPTY
      })
    )
  }

  /**
   * Load an archived media from the queue
   * @param data The prop and media url from the queue
   * @returns an observable for the request
   */
  private archivedMedia(data: {
    prop: Group
    url: string
    volume?: number
    type: string
  }) {
    if (
      data.type !== 'picture' &&
      data.type !== 'noise' &&
      data.type !== 'sound'
    ) {
      return EMPTY
    }
    const url = environment.url.mediaArchive
      .replace('$1', encodeURIComponent(data.url))
      .replace(
        '$2',
        new Date(data.prop.userData.date * 1000)
          .toISOString()
          .substring(0, 10)
          .replaceAll('-', '')
      )
    return this.http.get<{url?: string}>(url).pipe(
      tap((res) => {
        if (res?.url == null) {
          return
        }
        // No fallback this time since we're already loading an archived media
        if (data.type === 'picture') {
          this.makePicture(data.prop, res.url, false)
        } else if (data.type === 'noise') {
          this.makeNoise(data.prop, res.url, false)
        } else {
          // Reset bgUrl to treat the archive like a new sound
          this.audioSvc.bgUrl = ''
          this.makeSound(data.prop, res.url, data.volume, false)
        }
      })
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
      bitmap.close()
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
    const promises: Observable<unknown>[] = []
    let currentTag = null
    prop.traverse((child: Object3D) => {
      if (tag && child instanceof Group) {
        currentTag = child.parent.userData.rwx?.tag
        return
      }
      if (tag && currentTag !== +tag) {
        return
      }
      if (child instanceof Mesh) {
        this.saveOrigMaterial(child)
        child.material = child.material.map((m: MeshPhongMaterial) => {
          if (m.userData.rwx?.material == null) {
            return m
          }
          const newRWXMat = m.userData.rwx.material.clone()
          newRWXMat.texture = textureName
          newRWXMat.mask = maskName
          if (color != null) {
            newRWXMat.color = [color.r / 255, color.g / 255, color.b / 255]
          }
          const signature = newRWXMat.getMatSignature()
          if (
            !this.propSvc.rwxMaterialManager.hasThreeMaterialPack(signature)
          ) {
            this.propSvc.rwxMaterialManager.addRWXMaterial(newRWXMat, signature)
          }
          const curMat =
            this.propSvc.rwxMaterialManager.getThreeMaterialPack(signature)
          if (curMat.loadingPromises.length) {
            promises.push(forkJoin(curMat.loadingPromises))
          }
          this.disposePropMaterial(m)
          return curMat.threeMat
        })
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

    const textureUrl = `${this.propSvc.resPath()}/${prop.userData.corona.texture}${
      prop.userData.corona.texture.endsWith('.jpg') ? '' : '.jpg'
    }`
    const size = prop.userData.corona?.size / 100 || 1
    const color = prop.userData.light?.color ?? COLORS.white
    this.textureLoader.load(textureUrl, (bitmap) => {
      if (
        prop.parent == null ||
        prop.userData.corona == null ||
        prop.userData.coronaObj != null
      ) {
        bitmap.close()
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

  private makeNoise(prop: Group, url: string, fallbackArchive = true) {
    let remote = ''
    if (this.remoteUrl.test(url)) {
      remote = url
      url = `${environment.url.mediaProxy}${encodeURIComponent(url)}`
    } else {
      url = `${this.propSvc.audioPath()}/${url}`
    }
    this.audioLoader.load(
      url,
      (noise) => this.audioSvc.playNoise(noise),
      null,
      () => {
        // Error, usually 404
        if (remote && fallbackArchive && this.settings.get('archivedMedia')) {
          // Send to archive queue
          this.archiveApiQueue.next({
            prop,
            url: remote,
            type: 'noise'
          })
        }
      }
    )
  }

  makeSound(prop: Group, url: string, volume: number, fallbackArchive = true) {
    if (this.audioSvc.bgUrl === prop.userData.sound) {
      // Sound didn't change, don't load it again
      this.audioSvc.setSoundVolume(volume)
      return
    }
    let remote = ''
    if (this.remoteUrl.test(url)) {
      remote = url
      url = `${environment.url.mediaProxy}${encodeURIComponent(url)}`
    } else {
      url = `${this.propSvc.audioPath()}/${url}`
    }
    // This sound might not be working, but we still store it to keep track of it
    this.audioSvc.bgUrl = prop.userData.sound
    this.audioLoader.load(
      url,
      (sound) => {
        if (this.audioSvc.bgUrl === prop.userData.sound) {
          this.audioSvc.playSound(sound, volume)
        }
      },
      null,
      () => {
        // Error, usually 404
        if (remote && fallbackArchive && this.settings.get('archivedMedia')) {
          // Send to archive queue
          this.archiveApiQueue.next({
            prop,
            url: remote,
            volume,
            type: 'sound'
          })
        }
      }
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
