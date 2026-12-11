import type {Material, MeshPhongMaterial, Object3D} from 'three'
import {HttpClient} from '@angular/common/http'
import {computed, effect, inject, Service, signal} from '@angular/core'
import RWXLoader, {flattenGroup, RWXMaterialManager} from '@lemuria/rwx-loader'
import * as fflate from 'fflate'
import {map, Observable, shareReplay, Subject} from 'rxjs'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  LineSegments,
  LoadingManager,
  Mesh,
  MeshBasicMaterial,
  Vector3
} from 'three'
import {environment} from '../../environments/environment'
import {SettingsService} from '../settings/settings.service'
import {COLORS} from '../utils/constants'
import {
  disposeGroupGeometries,
  disposeGroupMaterials,
  disposeMaterial
} from '../utils/three'
import {modelName} from '../utils/utils'

export type PropCtl = [
  'nop',
  'forward',
  'backward',
  'left',
  'right',
  'up',
  'down',
  'rotX',
  'rotnX',
  'rotY',
  'rotnY',
  'rotZ',
  'rotnZ',
  'copy',
  'delete',
  'rotReset',
  'snapGrid',
  'deselect'
][number]

export type PropEntry = [
  number,
  number,
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  string?,
  string?
]

@Service()
export class PropService {
  private readonly http = inject(HttpClient)
  private readonly settings = inject(SettingsService)
  propControl = new Subject<PropCtl>()
  path = signal('')
  animatedPictures = new Set<MeshPhongMaterial>()
  rwxMaterialManager: RWXMaterialManager
  audioPath = computed(() => `${this.path()}/sounds`)
  resPath = computed(() => `${this.path()}/textures`)
  private unknown = this.createUnknownProp()
  private rwxPropLoader = new RWXLoader(new LoadingManager())
  private basicLoader = new RWXLoader(new LoadingManager())
  private objects = new Map<string, Observable<Group>>()
  private avatars = new Map<string, Observable<Group>>()
  private disposableModels = new Set<{rwx: Group; basic: boolean}>()
  private textureFiltering: boolean | null = null

  constructor() {
    this.rwxMaterialManager = new RWXMaterialManager(this.path(), {fflate})
    this.rwxPropLoader.setRWXMaterialManager(this.rwxMaterialManager)
    this.basicLoader.setFflate(fflate).setUseBasicMaterial(true)

    this.settings.updated.subscribe(() => {
      const filtering = this.settings.get('textureFiltering') ?? true
      if (filtering === this.textureFiltering) {
        return
      }
      this.textureFiltering = filtering
      this.rwxPropLoader.setForceTextureFiltering(filtering)
      this.basicLoader.setForceTextureFiltering(filtering)
      this.rwxMaterialManager.setTextureFiltering(filtering)
    })

    effect(() => {
      const resPath = this.resPath()
      const rwxPath = `${this.path()}/rwx`

      this.rwxMaterialManager.folder = resPath
      this.basicLoader.setPath(rwxPath).setResourcePath(resPath)
      this.rwxPropLoader.setPath(rwxPath).setResourcePath(resPath)
    })
  }

  props(
    worldId: number,
    minX: number | null,
    maxX: number | null,
    minZ: number | null,
    maxZ: number | null
  ) {
    // Craft params for props GET request
    const opts: {
      params: {
        min_x?: number
        max_x?: number
        min_z?: number
        max_z?: number
      }
    } = {
      params: {}
    }

    if (minX != null) {
      opts.params.min_x = minX
    }
    if (maxX != null) {
      opts.params.max_x = maxX
    }
    if (minZ != null) {
      opts.params.min_z = minZ
    }
    if (maxZ != null) {
      opts.params.max_z = maxZ
    }

    return this.http.get<{entries: PropEntry[]}>(
      `${environment.url.server}/world/${worldId}/props`,
      opts
    )
  }

  loadModel(name: string, basic = false): Observable<Group> {
    return this.loadRwxObject(name, this.objects, basic ? 'basic' : 'prop')
  }

  loadAvatar(name: string): Observable<Group> {
    return this.loadRwxObject(name, this.avatars, 'prop')
  }

  cleanCache() {
    for (const {rwx, basic} of this.disposableModels) {
      disposeGroupGeometries(rwx)
      if (basic) {
        disposeGroupMaterials(rwx)
      } else {
        rwx.traverse((child) => {
          if (child instanceof LineSegments) {
            disposeMaterial(child.material as Material)
          }
        })
      }
    }
    this.disposableModels.clear()
    this.objects.clear()
    this.avatars.clear()
    this.animatedPictures.clear()
    this.rwxMaterialManager.clear()
  }

  texturesNextFrame() {
    this.rwxMaterialManager.texturesNextFrame()
    for (const m of this.animatedPictures) {
      const anim = m.userData.rwx.animation
      if (anim != null && m.map != null) {
        anim.step = (anim.step + 1) % anim.yTiles
        m.map.offset.y = 1 - anim.yHeight * (anim.step + 1)
      }
    }
  }

  private createUnknownProp() {
    const unknownGeometry = new BufferGeometry()
    const positions = [-0.2, 0, 0, 0.2, 0, 0, 0, 0.2, 0]
    unknownGeometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array(positions), 3)
    )
    unknownGeometry.setIndex([0, 1, 2])
    unknownGeometry.clearGroups()
    unknownGeometry.addGroup(0, unknownGeometry.getIndex()!.count, 0)
    const unknown = new Group().add(
      new Mesh(unknownGeometry, [new MeshBasicMaterial({color: COLORS.black})])
    )
    unknown.userData.isError = true
    unknown.userData.rwx = {axisAlignment: 'zorienty'}
    this.setRwxBounds(unknown)
    return unknown
  }

  private setRwxBounds(rwx: Object3D) {
    const box = new Box3().setFromObject(rwx)
    const center = box.getCenter(new Vector3())
    rwx.userData.box = {
      x: box.max.x - box.min.x,
      y: box.max.y - box.min.y,
      z: box.max.z - box.min.z
    }
    rwx.userData.boxCenter = {x: center.x, y: center.y, z: center.z}
  }

  private cloneRwx(rwx: Group): Group {
    const clone = rwx.clone()
    clone.traverse((child: Object3D) => {
      if (child instanceof Mesh && Array.isArray(child.material)) {
        child.material = [...child.material]
      }
    })
    return clone
  }

  /**
   * Loads a prop or an avatar
   * @param name Name of the model
   * @param objectCache Cache to be used
   * @param loaderType Type of the loader
   * @returns
   */
  private loadRwxObject(
    name: string,
    objectCache: Map<string, Observable<Group>>,
    loaderType = 'basic'
  ) {
    name = modelName(name)
    const cacheKey = `${loaderType}:${name}`
    const object = objectCache.get(cacheKey)
    if (object !== undefined) {
      return object
    }

    const loader = loaderType === 'prop' ? this.rwxPropLoader : this.basicLoader
    const observable = new Observable<Group>((observer) => {
      loader.load(
        name,
        (loaded) => {
          // We flatten everything except RWX with tags (usually avatars)
          let hasTag = false
          loaded.traverse((child) => {
            if (child.userData.rwx?.tag) {
              hasTag = true
            }
          })
          const rwx = (
            !hasTag && loaded instanceof Group ? flattenGroup(loaded) : loaded
          ) as Group
          this.setRwxBounds(rwx)
          this.disposableModels.add({rwx, basic: loaderType !== 'prop'})
          observer.next(rwx)
          observer.complete()
        },
        null,
        () => {
          observer.next(this.unknown.clone())
          observer.complete()
        }
      )
    }).pipe(
      shareReplay(1),
      map((rwx) => this.cloneRwx(rwx))
    )
    objectCache.set(cacheKey, observable)
    return observable
  }
}
