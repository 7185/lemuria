import type {
  ColorSpace,
  MeshBasicMaterialParameters,
  MeshPhongMaterialParameters,
  Wrapping
} from 'three'
import {
  ClampToEdgeWrapping,
  DoubleSide,
  FileLoader,
  FrontSide,
  ImageBitmapLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  LinearSRGBColorSpace,
  MeshBasicMaterial,
  MeshPhongMaterial,
  MirroredRepeatWrapping,
  NearestFilter,
  RepeatWrapping,
  SRGBColorSpace,
  Texture
} from 'three'
import type {
  ApplyTextureOptions,
  FflateLike,
  GeometrySamplingValue,
  LightSamplingValue,
  MakeMaterialOptions,
  MaterialModeValue,
  RWXMaterialManagerOptions,
  RWXThreeMaterial,
  TextureAddressModeValue,
  TextureAnimation,
  TextureModeValue,
  TextureTarget,
  ThreeMaterialPack
} from './types.ts'
import {
  defaultAlphaTest,
  defaultSurface,
  extensionRegex,
  GeometrySampling,
  glossRatio,
  isAlphaExtensionRegex,
  LightSampling,
  MaterialMode,
  TextureAddressMode,
  TextureMode,
  urlRegex
} from './constants.ts'

let bitmapLoader: ImageBitmapLoader | null = null

function getBitmapLoader(): ImageBitmapLoader {
  if (bitmapLoader === null) {
    bitmapLoader = new ImageBitmapLoader().setOptions({
      imageOrientation: 'flipY'
    })
  }
  return bitmapLoader
}

function initAnimatedTexture(
  texture: Texture,
  width: number,
  height: number,
  animatedTextures: Set<Texture> | null
): boolean {
  if (animatedTextures === null || height <= width || height % width !== 0) {
    return false
  }
  const yHeight = width / height
  const animation: TextureAnimation = {
    yTiles: height / width,
    yHeight,
    step: 0
  }
  texture.userData.animation = animation
  texture.offset.y = 1 - yHeight
  texture.repeat.set(1, yHeight)
  animatedTextures.add(texture)
  return true
}

function buildTexture(
  bitmap: ImageBitmap | null,
  wrapping: Wrapping,
  colorSpace: ColorSpace | null = null,
  filtering = true,
  animatedTextures: Set<Texture> | null = null
): Texture | null {
  if (!bitmap || bitmap.width === 0 || bitmap.height === 0) {
    return null
  }

  const texture = new Texture(bitmap)
  texture.wrapS = wrapping
  texture.wrapT = wrapping
  if (colorSpace !== null) {
    texture.colorSpace = colorSpace
  }

  if (!filtering) {
    texture.minFilter = LinearMipmapNearestFilter
    texture.magFilter = NearestFilter
  }

  initAnimatedTexture(texture, bitmap.width, bitmap.height, animatedTextures)

  texture.needsUpdate = true
  return texture
}

function resolveOptionalTexturePath(
  name: string | null,
  folder: string,
  defaultExtension: string,
  allowURLs: boolean
): string | null {
  if (name == null) {
    return null
  }
  const isUrl = urlRegex.test(name)
  if (isUrl && !allowURLs) {
    console.error(
      `Full URLs not allowed for texture and mask paths, skipping ${name}`
    )
    return null
  }
  if (isUrl) {
    return name
  }
  return extensionRegex.test(name)
    ? `${folder}/${name}`
    : `${folder}/${name}${defaultExtension}`
}

function loadBitmap(
  path: string,
  build: (bitmap: ImageBitmap) => Texture | null
): Promise<Texture | null> {
  return new Promise((resolve) => {
    getBitmapLoader().load(
      path,
      (bitmap) => resolve(build(bitmap)),
      undefined,
      () => resolve(null)
    )
  })
}

function loadZipMask(
  maskFilePath: string,
  maskBaseName: string,
  fflate: FflateLike,
  wrapping: Wrapping,
  filtering: boolean,
  animatedTextures: Set<Texture> | null
): Promise<Texture | null> {
  return new Promise((resolve) => {
    const zipLoader = new FileLoader()
    zipLoader.setResponseType('arraybuffer')
    zipLoader.load(
      maskFilePath,
      (data) => {
        fflate.unzip(new Uint8Array(data as ArrayBuffer), (err, zipData) => {
          if (err) {
            resolve(null)
            return
          }
          const expectedName = `${maskBaseName.toLowerCase()}.bmp`
          const filename = Object.keys(zipData).find(
            (key) => key.toLowerCase() === expectedName
          )
          if (!filename) {
            console.warn(
              `No .bmp file candidate found within '${maskFilePath}'`
            )
            resolve(null)
            return
          }
          const bytes = zipData[filename]
          const buffer =
            bytes.byteOffset === 0 &&
            bytes.byteLength === bytes.buffer.byteLength
              ? (bytes.buffer as ArrayBuffer)
              : (bytes.slice().buffer as ArrayBuffer)
          const blob = new Blob([buffer], {type: 'image/bmp'})
          createImageBitmap(blob, {imageOrientation: 'flipY'})
            .then((bitmap) =>
              resolve(
                buildTexture(
                  bitmap,
                  wrapping,
                  LinearSRGBColorSpace,
                  filtering,
                  animatedTextures
                )
              )
            )
            .catch(() => resolve(null))
        })
      },
      undefined,
      () => resolve(null)
    )
  })
}

function loadCachedTexture(
  cacheKey: string,
  textureMap: Map<string, Promise<Texture | null>>,
  loadingPromises: Promise<Texture | null>[],
  createPromise: () => Promise<Texture | null>,
  apply: (texture: Texture) => void
): void {
  let promise = textureMap.get(cacheKey)
  if (promise === undefined) {
    promise = createPromise().then((texture) => {
      if (!texture) {
        textureMap.delete(cacheKey)
      }
      return texture
    })
    textureMap.set(cacheKey, promise)
  }

  loadingPromises.push(
    promise.then((texture) => {
      if (!texture) return null
      apply(texture)
      return texture
    })
  )
}

export function applyTextureToMat(
  threeMat: TextureTarget,
  folder: string,
  textureName: string,
  options: ApplyTextureOptions = {}
): void {
  const {
    textureExtension = '.jpg',
    maskName = null,
    maskExtension = '.zip',
    specularName = null,
    normalName = null,
    fflate = null,
    loadingPromises = [],
    textureWrapping = RepeatWrapping,
    alphaTest = defaultAlphaTest,
    textureFiltering = true,
    allowURLs = true,
    textureMap = new Map<string, Promise<Texture | null>>(),
    animatedTextures = null
  } = options

  const urlRes = urlRegex.exec(textureName)
  const extRes = extensionRegex.exec(textureName)
  const resolvedTextureExt = extRes ? '' : textureExtension

  if (urlRes && !allowURLs) {
    console.error(
      `Full URLs not allowed for texture and mask paths, skipping ${textureName}`
    )
    return
  }

  const texturePath = urlRes
    ? textureName
    : `${folder}/${textureName}${resolvedTextureExt}`

  if (extRes && isAlphaExtensionRegex.test(extRes[2])) {
    threeMat.alphaTest = alphaTest
    threeMat.transparent = true
  }

  loadCachedTexture(
    `tex_${texturePath}_${textureWrapping}_${textureFiltering}`,
    textureMap,
    loadingPromises,
    () =>
      loadBitmap(texturePath, (bitmap) =>
        buildTexture(
          bitmap,
          textureWrapping,
          SRGBColorSpace,
          textureFiltering,
          animatedTextures
        )
      ),
    (texture) => {
      threeMat.map = texture
      threeMat.needsUpdate = true
      if (texture.userData.animation !== undefined && threeMat.userData.rwx) {
        threeMat.userData.rwx.animation = texture.userData
          .animation as TextureAnimation
      }
    }
  )

  if (maskName != null) {
    threeMat.alphaTest = alphaTest
    threeMat.transparent = true

    const maskUrlRes = urlRegex.exec(maskName)
    const maskExtRes = extensionRegex.exec(maskName)
    const resolvedMaskExt = maskExtRes ? maskExtRes[2] : maskExtension
    let maskBaseName = maskExtRes ? maskExtRes[1] : maskName

    if (maskUrlRes) {
      if (!allowURLs) {
        console.error(
          `Full URLs not allowed for texture and mask paths, skipping ${maskName}`
        )
        return
      }
      maskBaseName = maskBaseName.slice(maskBaseName.lastIndexOf('/') + 1)
    }

    const maskFilePath = maskUrlRes
      ? maskName
      : `${folder}/${maskBaseName}${resolvedMaskExt}`

    loadCachedTexture(
      `mask_${maskFilePath}_${textureWrapping}_${textureFiltering}`,
      textureMap,
      loadingPromises,
      () => {
        if (resolvedMaskExt.toLowerCase() === '.zip') {
          return fflate != null
            ? loadZipMask(
                maskFilePath,
                maskBaseName,
                fflate,
                textureWrapping,
                textureFiltering,
                animatedTextures
              )
            : Promise.resolve(null)
        }
        return loadBitmap(maskFilePath, (bitmap) =>
          buildTexture(
            bitmap,
            textureWrapping,
            LinearSRGBColorSpace,
            textureFiltering,
            animatedTextures
          )
        )
      },
      (maskTexture) => {
        threeMat.alphaMap = maskTexture
        threeMat.needsUpdate = true
        if (
          maskTexture.userData.animation !== undefined &&
          threeMat.userData.rwx
        ) {
          threeMat.userData.rwx.maskAnimation = maskTexture.userData
            .animation as TextureAnimation
        }
      }
    )
  }

  const normalPath = resolveOptionalTexturePath(
    normalName,
    folder,
    textureExtension,
    allowURLs
  )
  if (normalPath != null) {
    loadCachedTexture(
      `norm_${normalPath}_${textureWrapping}`,
      textureMap,
      loadingPromises,
      () =>
        loadBitmap(normalPath, (bitmap) =>
          buildTexture(bitmap, textureWrapping)
        ),
      (normalMap) => {
        threeMat.normalMap = normalMap
        threeMat.needsUpdate = true
      }
    )
  }

  const specularPath = resolveOptionalTexturePath(
    specularName,
    folder,
    textureExtension,
    allowURLs
  )
  if (specularPath != null) {
    loadCachedTexture(
      `spec_${specularPath}_${textureWrapping}`,
      textureMap,
      loadingPromises,
      () =>
        loadBitmap(specularPath, (bitmap) =>
          buildTexture(bitmap, textureWrapping)
        ),
      (specularMap) => {
        threeMat.specularMap = specularMap
        threeMat.needsUpdate = true
      }
    )
  }
}

export function makeThreeMaterial(
  rwxMaterial: RWXMaterial,
  folder: string,
  options: MakeMaterialOptions = {}
): ThreeMaterialPack {
  const {
    textureExtension = '.jpg',
    maskExtension = '.zip',
    fflate = null,
    useBasicMaterial = false,
    alphaTest = defaultAlphaTest,
    allowURLs = true,
    textureMap = new Map<string, Promise<Texture | null>>(),
    animatedTextures = null
  } = options

  const baseDict: MeshBasicMaterialParameters = {
    name: rwxMaterial.getMatSignature(),
    opacity: rwxMaterial.opacity,
    wireframe: rwxMaterial.geometrysampling < GeometrySampling.SOLID
  }

  if (rwxMaterial.materialmode === MaterialMode.NULL) {
    baseDict.side = FrontSide
  } else if (rwxMaterial.materialmode === MaterialMode.DOUBLE) {
    baseDict.side = DoubleSide
  } else if (rwxMaterial.materialmode === MaterialMode.NONE) {
    baseDict.visible = false
  }

  if (rwxMaterial.opacity < 1) {
    baseDict.transparent = true
  }

  const textureFiltering =
    options.textureFiltering ??
    rwxMaterial.texturemodes.includes(TextureMode.FILTER)

  let textureWrapping: Wrapping = ClampToEdgeWrapping
  if (rwxMaterial.textureaddressmode === TextureAddressMode.WRAP) {
    textureWrapping = RepeatWrapping
  } else if (rwxMaterial.textureaddressmode === TextureAddressMode.MIRROR) {
    textureWrapping = MirroredRepeatWrapping
  }

  const surface = rwxMaterial.texturemodes.includes(TextureMode.LIT)
    ? rwxMaterial.surface
    : defaultSurface

  let threeMat: RWXThreeMaterial
  if (useBasicMaterial) {
    threeMat = new MeshBasicMaterial(baseDict)
  } else {
    const phongDict: MeshPhongMaterialParameters = {...baseDict}
    if (rwxMaterial.lightsampling === LightSampling.FACET) {
      phongDict.flatShading = true
    } else if (rwxMaterial.lightsampling === LightSampling.VERTEX) {
      phongDict.flatShading = false
    }
    const whiteSpecular = Math.trunc(surface[2] * glossRatio * 255)
    phongDict.specular =
      (whiteSpecular << 16) + (whiteSpecular << 8) + whiteSpecular
    const whiteEmissive = Math.trunc(surface[1])
    phongDict.emissive =
      (whiteEmissive << 16) + (whiteEmissive << 8) + whiteEmissive
    phongDict.shininess = 0
    threeMat = new MeshPhongMaterial(phongDict)
  }

  threeMat.userData.rwx = {material: rwxMaterial.clone()}
  threeMat.userData.collision = rwxMaterial.collision
  threeMat.userData.ratio = rwxMaterial.ratio

  const loadingPromises: Promise<Texture | null>[] = []
  const brightnessRatio = Math.max(...surface)

  if (rwxMaterial.texture == null) {
    threeMat.color.set(rwxMaterial.getColorHexValue())
    threeMat.color.multiplyScalar(brightnessRatio)
  } else {
    threeMat.color.set(
      rwxMaterial.tint ? rwxMaterial.getColorHexValue() : 0xffffff
    )
    threeMat.color.multiplyScalar(brightnessRatio)

    applyTextureToMat(threeMat, folder, rwxMaterial.texture, {
      textureExtension,
      maskName: rwxMaterial.mask,
      maskExtension,
      specularName: rwxMaterial.specularMap,
      normalName: rwxMaterial.normalMap,
      fflate,
      loadingPromises,
      textureWrapping,
      alphaTest,
      textureFiltering,
      allowURLs,
      textureMap,
      animatedTextures
    })
  }

  threeMat.needsUpdate = true

  return {threeMat, loadingPromises}
}

export function cloneMaterialWithTexture<
  T extends MeshPhongMaterial | MeshBasicMaterial
>(prev: T, map: Texture): T {
  const mat = prev.clone() as T
  mat.userData = {
    collision: prev.userData.collision,
    ratio: prev.userData.ratio,
    rwx: {material: prev.userData.rwx?.material}
  }
  mat.color.setRGB(1, 1, 1)
  mat.map = map
  mat.needsUpdate = true
  return mat
}

export class RWXMaterial {
  color: [number, number, number] = [0, 0, 0]
  surface: [number, number, number] = [
    defaultSurface[0],
    defaultSurface[1],
    defaultSurface[2]
  ]
  opacity = 1
  lightsampling: LightSamplingValue = LightSampling.FACET
  geometrysampling: GeometrySamplingValue = GeometrySampling.SOLID
  texturemodes: TextureModeValue[] = [
    TextureMode.LIT,
    TextureMode.FORESHORTEN,
    TextureMode.FILTER
  ]
  materialmode: MaterialModeValue = MaterialMode.NULL
  texture: string | null = null
  tint = false
  mask: string | null = null
  normalMap: string | null = null
  specularMap: string | null = null
  textureaddressmode: TextureAddressModeValue = TextureAddressMode.WRAP
  collision = true
  tag = 0
  ratio = 1

  clone(): RWXMaterial {
    const cloned = new RWXMaterial()
    cloned.color = [...this.color]
    cloned.surface = [...this.surface]
    cloned.opacity = this.opacity
    cloned.lightsampling = this.lightsampling
    cloned.geometrysampling = this.geometrysampling
    cloned.texturemodes = [...this.texturemodes]
    cloned.materialmode = this.materialmode
    cloned.texture = this.texture
    cloned.tint = this.tint
    cloned.mask = this.mask
    cloned.normalMap = this.normalMap
    cloned.specularMap = this.specularMap
    cloned.textureaddressmode = this.textureaddressmode
    cloned.collision = this.collision
    cloned.tag = this.tag
    cloned.ratio = this.ratio
    return cloned
  }

  getColorHexValue(): number {
    return (
      (Math.trunc(this.color[0] * 255) << 16) +
      (Math.trunc(this.color[1] * 255) << 8) +
      Math.trunc(this.color[2] * 255)
    )
  }

  getMatSignature(): string {
    return (
      `${Math.round(this.color[0] * 1000)},${Math.round(this.color[1] * 1000)},${Math.round(this.color[2] * 1000)}` +
      `_${Math.round(this.surface[0] * 1000)},${Math.round(this.surface[1] * 1000)},${Math.round(this.surface[2] * 1000)}` +
      `_${Math.round(this.opacity * 1000)}_${this.lightsampling}_${this.geometrysampling}` +
      `_${this.texturemodes.join('')}_${this.materialmode}_${this.texture ?? ''}_${+this.tint}` +
      `_${this.mask ?? ''}_${this.specularMap ?? ''}_${this.normalMap ?? ''}` +
      `_${this.textureaddressmode}_${+this.collision}_${this.tag}_${Math.round(this.ratio * 100)}`
    )
  }
}

export class RWXMaterialManager {
  threeMaterialMap = new Map<string, ThreeMaterialPack>()
  textureMap = new Map<string, Promise<Texture | null>>()
  animatedTextures = new Set<Texture>()
  folder: string
  textureExtension: string
  maskExtension: string
  fflate: FflateLike | null
  useBasicMaterial: boolean
  alphaTest: number
  allowURLs: boolean
  textureFiltering: boolean | null

  constructor(folder: string, options: RWXMaterialManagerOptions = {}) {
    this.folder = folder
    this.textureExtension = options.textureExtension ?? '.jpg'
    this.maskExtension = options.maskExtension ?? '.zip'
    this.fflate = options.fflate ?? null
    this.useBasicMaterial = options.useBasicMaterial ?? false
    this.alphaTest = options.alphaTest ?? defaultAlphaTest
    this.allowURLs = options.allowURLs ?? false
    this.textureFiltering = options.textureFiltering ?? null
  }

  addRWXMaterial(
    newRWXMaterial: RWXMaterial,
    signature: string | null = null
  ): void {
    const finalSignature = signature || newRWXMaterial.getMatSignature()
    const threeMaterial = makeThreeMaterial(newRWXMaterial, this.folder, {
      textureExtension: this.textureExtension,
      maskExtension: this.maskExtension,
      fflate: this.fflate,
      useBasicMaterial: this.useBasicMaterial,
      alphaTest: this.alphaTest,
      allowURLs: this.allowURLs,
      textureFiltering: this.textureFiltering,
      textureMap: this.textureMap,
      animatedTextures: this.animatedTextures
    })
    threeMaterial.signature = finalSignature
    this.threeMaterialMap.set(finalSignature, threeMaterial)
  }

  setTextureFiltering(filtering: boolean | null): void {
    this.textureFiltering = filtering
    if (filtering === null) return
    for (const [key, texPromise] of this.textureMap) {
      if (key.startsWith('tex_') || key.startsWith('mask_')) {
        texPromise.then((texture) => {
          if (!texture || this.textureFiltering === null) return
          texture.minFilter = this.textureFiltering
            ? LinearMipmapLinearFilter
            : LinearMipmapNearestFilter
          texture.magFilter = this.textureFiltering
            ? LinearFilter
            : NearestFilter
          texture.needsUpdate = true
        })
      }
    }
  }

  hasThreeMaterialPack(signature: string): boolean {
    return this.threeMaterialMap.has(signature)
  }

  getThreeMaterialPack(signature: string): ThreeMaterialPack | undefined {
    return this.threeMaterialMap.get(signature)
  }

  removeThreeMaterialPack(signature: string): void {
    this.threeMaterialMap.delete(signature)
  }

  clear(): void {
    for (const pack of this.threeMaterialMap.values()) {
      pack.threeMat.dispose()
    }
    this.threeMaterialMap.clear()
    for (const texPromise of this.textureMap.values()) {
      texPromise.then((texture) => {
        if (texture) {
          this.animatedTextures.delete(texture)
          texture.dispose()
        }
      })
    }
    this.textureMap.clear()
    this.animatedTextures.clear()
  }

  async loadTexture(
    textureName: string,
    maskName: string | null = null,
    folder: string = this.folder
  ): Promise<{map: Texture | null; alphaMap: Texture | null}> {
    const target: TextureTarget = {
      map: null,
      alphaMap: null,
      userData: {rwx: {}}
    }
    const loadingPromises: Promise<Texture | null>[] = []
    applyTextureToMat(target, folder, textureName, {
      textureExtension: this.textureExtension,
      maskName,
      maskExtension: this.maskExtension,
      fflate: this.fflate,
      loadingPromises,
      alphaTest: 0,
      allowURLs: false,
      textureMap: this.textureMap
    })
    await Promise.all(loadingPromises)
    return {map: target.map ?? null, alphaMap: target.alphaMap ?? null}
  }

  registerAnimatedTexture(
    texture: Texture,
    width: number,
    height: number
  ): boolean {
    return initAnimatedTexture(texture, width, height, this.animatedTextures)
  }

  unregisterAnimatedTexture(texture: Texture): void {
    this.animatedTextures.delete(texture)
  }

  texturesNextFrame(): void {
    for (const texture of this.animatedTextures) {
      const animation = texture.userData.animation as
        | TextureAnimation
        | undefined
      if (!animation) continue
      animation.step = (animation.step + 1) % animation.yTiles
      texture.offset.y =
        1 - animation.yHeight - animation.step * animation.yHeight
    }
  }
}

export class RWXMaterialTracker {
  manager: RWXMaterialManager
  currentRWXMaterial = new RWXMaterial()
  currentMaterialID: number | null = null
  cachedMaterialID: number | null = null
  currentMaterialList: ThreeMaterialPack[] = []
  signatureMap = new Map<string, number>()
  committedMaterialsAmount = 0
  currentMaterialSignature = ''

  constructor(manager: RWXMaterialManager) {
    this.manager = manager
  }

  getCurrentMaterialID(): number {
    if (this.cachedMaterialID !== null) {
      return this.cachedMaterialID
    }

    const materialSignature = this.currentRWXMaterial.getMatSignature()
    const existingId = this.signatureMap.get(materialSignature)
    if (existingId !== undefined) {
      this.currentMaterialSignature = materialSignature
      this.cachedMaterialID = existingId
      return existingId
    }

    if (!this.manager.hasThreeMaterialPack(materialSignature)) {
      this.manager.addRWXMaterial(this.currentRWXMaterial, materialSignature)
    }

    if (this.currentMaterialSignature !== materialSignature) {
      this.currentMaterialSignature = materialSignature
      this.currentMaterialID =
        this.currentMaterialID === null ? 0 : this.currentMaterialID + 1
      this.signatureMap.set(materialSignature, this.currentMaterialID)
      this.currentMaterialList.push(
        this.manager.getThreeMaterialPack(materialSignature)!
      )
    }

    this.cachedMaterialID = this.currentMaterialID!
    return this.cachedMaterialID
  }

  getCurrentMaterial(): ThreeMaterialPack {
    const signature = this.currentRWXMaterial.getMatSignature()
    if (!this.manager.hasThreeMaterialPack(signature)) {
      this.manager.addRWXMaterial(this.currentRWXMaterial, signature)
    }
    return this.manager.getThreeMaterialPack(signature)!
  }

  clearCurrentMaterialList(currentMat: RWXMaterial = new RWXMaterial()): void {
    this.currentMaterialID = null
    this.cachedMaterialID = null
    this.currentMaterialList = []
    this.signatureMap.clear()
    this.currentMaterialSignature = ''
    this.currentRWXMaterial = currentMat
    this.committedMaterialsAmount = 0
  }

  commitMaterials(): void {
    this.committedMaterialsAmount = this.currentMaterialList.length
  }

  getCommittedMaterialList(): ThreeMaterialPack[] {
    return this.currentMaterialList.slice(0, this.committedMaterialsAmount)
  }
}
