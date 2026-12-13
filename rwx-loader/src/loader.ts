import type {Mesh} from 'three'
import {
  BufferGeometry,
  FileLoader,
  Group,
  Loader,
  MathUtils,
  Matrix4,
  Vector4
} from 'three'
import type {FflateLike, ParseContext} from './types.ts'
import {
  defaultAlphaTest,
  firstClumpName,
  GeometrySampling,
  LightSampling,
  MaterialMode,
  scaleGroupName,
  signTag,
  spacesRegex,
  TextureAddressMode,
  TextureMode
} from './constants.ts'
import {flattenGroup} from './flatten.ts'
import {
  addBlock,
  addCone,
  addCylinder,
  addDisc,
  addHemisphere,
  addPolygon,
  addQuad,
  addSphere,
  addTriangle,
  clearGeometry,
  clearMaterialRatio,
  clearMaterialTag,
  commitMaterialTag,
  loadCurrentTransform,
  makeMeshToCurrentGroup,
  popCurrentGroup,
  popCurrentMaterial,
  pushCurrentGroup,
  pushCurrentMaterial,
  saveCurrentTransform,
  setMaterialRatio
} from './geometry.ts'
import {RWXMaterialManager, RWXMaterialTracker} from './material.ts'

const _tmpVec4 = new Vector4()
const _tmpMat4 = new Matrix4()

function parseNums(parts: string[], count: number): number[] | null {
  if (parts.length < count + 1) return null
  const out: number[] = []
  for (let i = 1; i <= count; i++) {
    const n = Number(parts[i])
    if (Number.isNaN(n)) return null
    out.push(n)
  }
  return out
}

function parseInts(
  parts: string[],
  start: number,
  count: number
): number[] | null {
  if (parts.length < start + count) return null
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    const n = Number(parts[start + i])
    if (!Number.isInteger(n)) return null
    out.push(n)
  }
  return out
}

function parseOptionalTag(parts: string[], tagIdx: number): number | undefined {
  if (parts.length < tagIdx + 2 || parts[tagIdx].toLowerCase() !== 'tag') {
    return undefined
  }
  const tag = parseInt(parts[tagIdx + 1], 10)
  return Number.isNaN(tag) ? undefined : tag
}

export class RWXLoader extends Loader<Group | Mesh> {
  private static readonly tabsRegex = /\t/g
  private static readonly newLineRegex = /[\n\r]+/g
  private static readonly nonCommentRegex = /^([^#]*?)#(?!!)/

  fflate: FflateLike | null = null
  textureExtension = '.jpg'
  maskExtension = '.zip'
  waitFullLoad = false
  flatten = false
  useBasicMaterial = false
  rwxMaterialManager: RWXMaterialManager | null = null
  enableTextures = true
  useLawsonEdgeFlipping = true
  alphaTest: number = defaultAlphaTest
  forceTextureFiltering = true
  correctInvalidNormals = false
  allowURLs = false

  setFflate(fflate: FflateLike | null): this {
    this.fflate = fflate
    return this
  }

  setTextureExtension(textureExtension: string): this {
    this.textureExtension = textureExtension
    return this
  }

  setMaskExtension(maskExtension: string): this {
    this.maskExtension = maskExtension
    return this
  }

  setWaitFullLoad(waitFullLoad: boolean): this {
    this.waitFullLoad = waitFullLoad
    return this
  }

  setFlatten(flatten: boolean): this {
    this.flatten = flatten
    return this
  }

  setUseBasicMaterial(useBasicMaterial: boolean): this {
    this.useBasicMaterial = useBasicMaterial
    return this
  }

  setRWXMaterialManager(rwxMgr: RWXMaterialManager | null): this {
    this.rwxMaterialManager = rwxMgr
    return this
  }

  setEnableTextures(enableTextures: boolean): this {
    this.enableTextures = enableTextures
    return this
  }

  setUseLawsonEdgeFlipping(useLawsonEdgeFlipping: boolean): this {
    this.useLawsonEdgeFlipping = useLawsonEdgeFlipping
    return this
  }

  setAlphaTest(alphaTest: number): this {
    this.alphaTest = alphaTest
    return this
  }

  setForceTextureFiltering(forceTextureFiltering: boolean): this {
    this.forceTextureFiltering = forceTextureFiltering
    return this
  }

  setCorrectInvalidNormals(correctInvalidNormals: boolean): this {
    this.correctInvalidNormals = correctInvalidNormals
    return this
  }

  setAllowURLs(allowURLs: boolean): this {
    this.allowURLs = allowURLs
    return this
  }

  override load(
    rwxFile: string,
    onLoad: (data: Group | Mesh) => void,
    onProgress?: (event: ProgressEvent) => void,
    onError?: (err: unknown) => void
  ): void {
    const loader = new FileLoader(this.manager)
    loader.setRequestHeader(this.requestHeader)
    loader.setWithCredentials(this.withCredentials)
    loader.load(
      `${this.path}/${rwxFile}`,
      (text) => {
        try {
          this.parse(rwxFile, text as string, this.resourcePath, onLoad)
        } catch (e) {
          if (onError) {
            onError(e)
          } else {
            console.error(e)
          }
          this.manager.itemError(rwxFile)
        }
      },
      onProgress,
      onError
    )
  }

  parse(
    name: string,
    str: string,
    textureFolderPath: string,
    onParse: (result: Group | Mesh) => void
  ): void {
    const rootGroup = new Group()
    rootGroup.name = name
    rootGroup.userData.rwx = {axisAlignment: 'none'}

    // Scale by 10 to convert Active Worlds decameters to meters
    const scaleGroup = new Group()
    scaleGroup.scale.set(10, 10, 10)
    scaleGroup.updateMatrix()
    scaleGroup.name = scaleGroupName
    rootGroup.add(scaleGroup)

    const manager =
      this.rwxMaterialManager ??
      new RWXMaterialManager(textureFolderPath, {
        textureExtension: this.textureExtension,
        maskExtension: this.maskExtension,
        fflate: this.fflate,
        useBasicMaterial: this.useBasicMaterial,
        alphaTest: this.alphaTest,
        allowURLs: this.allowURLs
      })

    const ctx: ParseContext = {
      rootGroup,
      currentGroup: scaleGroup,
      transformSaves: [],
      materialStack: [],
      currentTransform: new Matrix4(),
      currentBufferGeometry: new BufferGeometry(),
      currentBufferVertices: [],
      currentBufferUVs: [],
      currentBufferFaces: [],
      currentBufferFaceCount: 0,
      currentBufferGroupFirstFaceID: 0,
      previousMaterialID: null,
      wireframeBuckets: new Map(),
      rwxPrototypes: new Map(),
      loadingPromises: [],
      materialTracker: new RWXMaterialTracker(manager),
      taggedMaterials: {},
      quadRatioHint: null,
      triangleRatioHint: null,
      useLawsonEdgeFlipping: this.useLawsonEdgeFlipping,
      correctInvalidNormals: this.correctInvalidNormals
    }

    ctx.materialStack.push(ctx.materialTracker.currentRWXMaterial)

    let transformBeforeProto: Matrix4 | null = null
    let groupBeforeProto: Group | null = null
    let firstClumpStarted = false

    const lines = str.split(RWXLoader.newLineRegex)

    try {
      for (let i = 0, l = lines.length; i < l; i++) {
        let line = lines[i].trim()
        if (line.length === 0) continue

        if (line.includes('\t')) {
          line = line.replace(RWXLoader.tabsRegex, ' ')
        }

        if (line.includes('#')) {
          const commentRes = RWXLoader.nonCommentRegex.exec(line)
          if (commentRes != null) {
            line = commentRes[1].trim()
            if (line.length === 0) continue
          }
        }

        if (line.startsWith('#!')) {
          line = line.slice(2).trimStart()
          if (line.length === 0) continue
        }

        const parts = line.split(spacesRegex)
        const cmd = parts[0].toLowerCase()

        if (cmd !== 'triangle' && cmd !== 'triangleext') {
          ctx.triangleRatioHint = null
        }
        if (cmd !== 'quad' && cmd !== 'quadext') {
          ctx.quadRatioHint = null
        }

        if (
          cmd !== 'vertex' &&
          cmd !== 'vertexext' &&
          cmd !== 'triangle' &&
          cmd !== 'triangleext' &&
          cmd !== 'quad' &&
          cmd !== 'quadext'
        ) {
          ctx.materialTracker.cachedMaterialID = null
        }

        switch (cmd) {
          case 'vertex':
          case 'vertexext': {
            const coords = parseNums(parts, 3)
            if (!coords) break
            let u = 0
            let v = 0
            if (parts.length >= 7 && parts[4].toLowerCase() === 'uv') {
              const pu = Number(parts[5])
              const pv = Number(parts[6])
              if (Number.isNaN(pu) || Number.isNaN(pv)) break
              u = pu
              v = 1 - pv
            }
            _tmpVec4
              .set(coords[0], coords[1], coords[2], 1)
              .applyMatrix4(ctx.currentTransform)
            ctx.currentBufferVertices.push(_tmpVec4.x, _tmpVec4.y, _tmpVec4.z)
            ctx.currentBufferUVs.push(u, v)
            break
          }

          case 'triangle':
          case 'triangleext': {
            const ids = parseInts(parts, 1, 3)
            if (!ids) break
            const a = ids[0] - 1
            const b = ids[1] - 1
            const c = ids[2] - 1
            const tag = parseOptionalTag(parts, 4)
            if (tag !== undefined) {
              if (tag === signTag) {
                setMaterialRatio(ctx, a, b, c)
              } else {
                ctx.triangleRatioHint = null
              }
              commitMaterialTag(ctx, tag)
            } else {
              ctx.triangleRatioHint = null
            }
            addTriangle(ctx, a, b, c)
            if (tag !== undefined) {
              clearMaterialTag(ctx)
              clearMaterialRatio(ctx)
            }
            break
          }

          case 'quad':
          case 'quadext': {
            const ids = parseInts(parts, 1, 4)
            if (!ids) break
            const a = ids[0] - 1
            const b = ids[1] - 1
            const c = ids[2] - 1
            const d = ids[3] - 1
            const tag = parseOptionalTag(parts, 5)
            if (tag !== undefined) {
              if (tag === signTag) {
                setMaterialRatio(ctx, a, b, c, true)
              } else {
                ctx.quadRatioHint = null
              }
              commitMaterialTag(ctx, tag)
            } else {
              ctx.quadRatioHint = null
            }
            addQuad(ctx, a, b, c, d)
            if (tag !== undefined) {
              clearMaterialTag(ctx)
              clearMaterialRatio(ctx)
            }
            break
          }

          case 'polygon':
          case 'polygonext': {
            const polyLen = parseInt(parts[1], 10)
            if (Number.isNaN(polyLen) || polyLen < 3) break
            const ids = parseInts(parts, 2, polyLen)
            if (!ids) break
            const polyIDs: number[] = []
            for (let i = ids.length - 1; i >= 0; i--) {
              polyIDs.push(ids[i] - 1)
            }
            const tag = parseOptionalTag(parts, 2 + polyLen)
            if (tag !== undefined) {
              commitMaterialTag(ctx, tag)
            }
            addPolygon(ctx, polyIDs)
            if (tag !== undefined) {
              clearMaterialTag(ctx)
            }
            break
          }

          case 'clumpbegin': {
            makeMeshToCurrentGroup(ctx)
            clearGeometry(ctx)
            pushCurrentGroup(ctx)
            pushCurrentMaterial(ctx)
            if (!firstClumpStarted && groupBeforeProto === null) {
              ctx.currentGroup.name = firstClumpName
              firstClumpStarted = true
            }
            break
          }

          case 'clumpend': {
            makeMeshToCurrentGroup(ctx)
            popCurrentMaterial(ctx)
            popCurrentGroup(ctx)
            clearGeometry(ctx)
            break
          }

          case 'transformbegin':
            saveCurrentTransform(ctx)
            break

          case 'transformend':
            loadCurrentTransform(ctx)
            break

          case 'protobegin': {
            if (parts.length < 2) break
            groupBeforeProto = ctx.currentGroup
            transformBeforeProto = ctx.currentTransform
            pushCurrentMaterial(ctx)

            const newGroup = new Group()
            newGroup.userData.rwx = {}
            ctx.rwxPrototypes.set(parts[1], newGroup)
            ctx.currentTransform = new Matrix4()
            clearGeometry(ctx)
            ctx.currentGroup = newGroup
            break
          }

          case 'protoend': {
            makeMeshToCurrentGroup(ctx)
            if (groupBeforeProto != null) {
              ctx.currentGroup = groupBeforeProto
              groupBeforeProto = null
            }
            if (transformBeforeProto != null) {
              ctx.currentTransform = transformBeforeProto
              transformBeforeProto = null
            }
            popCurrentMaterial(ctx)
            clearGeometry(ctx)
            break
          }

          case 'protoinstance': {
            if (parts.length < 2) break
            const proto = ctx.rwxPrototypes.get(parts[1])?.clone()
            if (proto != null) {
              proto.applyMatrix4(ctx.currentTransform)
              ctx.currentGroup.add(proto)
            }
            break
          }

          case 'texture': {
            if (!this.enableTextures || parts.length < 2) break
            const mat = ctx.materialTracker.currentRWXMaterial
            const texture = parts[1].toLowerCase()
            mat.texture = texture === 'null' ? null : texture
            mat.mask = null
            mat.normalMap = null
            mat.specularMap = null

            for (let j = 2; j + 1 < parts.length; j++) {
              const key = parts[j].toLowerCase()
              if (key === 'mask') {
                mat.mask = parts[++j]
              } else if (key === 'normal') {
                mat.normalMap = parts[++j]
              } else if (key === 'specular') {
                mat.specularMap = parts[++j]
              }
            }
            break
          }

          case 'color': {
            const c = parseNums(parts, 3)
            if (c) {
              ctx.materialTracker.currentRWXMaterial.color = [c[0], c[1], c[2]]
            }
            break
          }

          case 'opacity': {
            const v = parseNums(parts, 1)
            if (v) {
              ctx.materialTracker.currentRWXMaterial.opacity = v[0]
            }
            break
          }

          case 'identity':
            ctx.currentTransform.identity()
            break

          case 'transform': {
            const t = parseNums(parts, 16)
            if (t) {
              if (t[15] === 0) t[15] = 1
              ctx.currentTransform.fromArray(t)
            }
            break
          }

          case 'translate': {
            const t = parseNums(parts, 3)
            if (t) {
              ctx.currentTransform.multiply(
                _tmpMat4.makeTranslation(t[0], t[1], t[2])
              )
            }
            break
          }

          case 'rotate': {
            const r = parseNums(parts, 4)
            if (!r) break
            if (r[0]) {
              ctx.currentTransform.multiply(
                _tmpMat4.makeRotationX(MathUtils.degToRad(r[0] * r[3]))
              )
            }
            if (r[1]) {
              ctx.currentTransform.multiply(
                _tmpMat4.makeRotationY(MathUtils.degToRad(r[1] * r[3]))
              )
            }
            if (r[2]) {
              ctx.currentTransform.multiply(
                _tmpMat4.makeRotationZ(MathUtils.degToRad(r[2] * r[3]))
              )
            }
            break
          }

          case 'scale': {
            const s = parseNums(parts, 3)
            if (s) {
              ctx.currentTransform.multiply(
                _tmpMat4.makeScale(s[0], s[1], s[2])
              )
            }
            break
          }

          case 'surface': {
            const s = parseNums(parts, 3)
            if (s) {
              ctx.materialTracker.currentRWXMaterial.surface = [
                s[0],
                s[1],
                s[2]
              ]
            }
            break
          }

          case 'ambient': {
            const v = parseNums(parts, 1)
            if (v) ctx.materialTracker.currentRWXMaterial.surface[0] = v[0]
            break
          }

          case 'diffuse': {
            const v = parseNums(parts, 1)
            if (v) ctx.materialTracker.currentRWXMaterial.surface[1] = v[0]
            break
          }

          case 'specular': {
            const v = parseNums(parts, 1)
            if (v) ctx.materialTracker.currentRWXMaterial.surface[2] = v[0]
            break
          }

          case 'materialmode':
          case 'materialmodes':
          case 'addmaterialmode':
          case 'addmaterialmodes': {
            if (parts.length < 2) break
            const mm = parts[1].toUpperCase() as keyof typeof MaterialMode
            if (mm in MaterialMode) {
              ctx.materialTracker.currentRWXMaterial.materialmode =
                MaterialMode[mm]
            }
            break
          }

          case 'collision': {
            if (parts.length < 2) break
            const c = parts[1].toLowerCase()
            if (c === 'on' || c === 'off') {
              ctx.materialTracker.currentRWXMaterial.collision = c === 'on'
            }
            break
          }

          case 'lightsampling': {
            if (parts.length < 2) break
            const ls = parts[1].toUpperCase() as keyof typeof LightSampling
            if (ls in LightSampling) {
              ctx.materialTracker.currentRWXMaterial.lightsampling =
                LightSampling[ls]
            }
            break
          }

          case 'geometrysampling': {
            if (parts.length < 2) break
            const gs = parts[1].toUpperCase() as keyof typeof GeometrySampling
            if (gs in GeometrySampling) {
              ctx.materialTracker.currentRWXMaterial.geometrysampling =
                GeometrySampling[gs]
            }
            break
          }

          case 'texturemode':
          case 'texturemodes': {
            if (parts.length < 2) break
            const mat = ctx.materialTracker.currentRWXMaterial
            mat.texturemodes = []
            if (parts[1].toLowerCase() !== 'null') {
              for (let j = 1; j < parts.length; j++) {
                const tm = parts[j].toUpperCase() as keyof typeof TextureMode
                if (
                  tm in TextureMode &&
                  !mat.texturemodes.includes(TextureMode[tm])
                ) {
                  mat.texturemodes.push(TextureMode[tm])
                }
              }
              if (
                this.forceTextureFiltering &&
                !mat.texturemodes.includes(TextureMode.FILTER)
              ) {
                mat.texturemodes.push(TextureMode.FILTER)
              }
              mat.texturemodes.sort()
            }
            break
          }

          case 'addtexturemode': {
            if (parts.length < 2) break
            const tm = parts[1].toUpperCase() as keyof typeof TextureMode
            const mat = ctx.materialTracker.currentRWXMaterial
            if (
              tm in TextureMode &&
              !mat.texturemodes.includes(TextureMode[tm])
            ) {
              mat.texturemodes.push(TextureMode[tm])
              mat.texturemodes.sort()
            }
            break
          }

          case 'removetexturemode': {
            if (parts.length < 2) break
            const tm = parts[1].toUpperCase() as keyof typeof TextureMode
            if (tm in TextureMode) {
              if (
                this.forceTextureFiltering &&
                TextureMode[tm] === TextureMode.FILTER
              ) {
                break
              }
              const mat = ctx.materialTracker.currentRWXMaterial
              const idx = mat.texturemodes.indexOf(TextureMode[tm])
              if (idx >= 0) {
                mat.texturemodes.splice(idx, 1)
                mat.texturemodes.sort()
              }
            }
            break
          }

          case 'textureaddressmode': {
            if (parts.length < 2) break
            const tam =
              parts[1].toUpperCase() as keyof typeof TextureAddressMode
            if (tam in TextureAddressMode) {
              ctx.materialTracker.currentRWXMaterial.textureaddressmode =
                TextureAddressMode[tam]
            }
            break
          }

          case 'axisalignment': {
            if (parts.length < 2) break
            const align = parts[1].toLowerCase()
            if (
              align === 'none' ||
              align === 'zorientx' ||
              align === 'zorienty' ||
              align === 'xyz'
            ) {
              ctx.rootGroup.userData.rwx.axisAlignment = align
            }
            break
          }

          case 'block': {
            const b = parseNums(parts, 3)
            if (b) addBlock(ctx, b[0], b[1], b[2])
            break
          }

          case 'cone': {
            const c = parseNums(parts, 3)
            if (c) addCone(ctx, c[0], c[1], Math.trunc(c[2]))
            break
          }

          case 'cylinder': {
            const c = parseNums(parts, 4)
            if (c) addCylinder(ctx, c[0], c[1], c[2], Math.trunc(c[3]))
            break
          }

          case 'disc': {
            const d = parseNums(parts, 3)
            if (d) addDisc(ctx, d[0], d[1], Math.trunc(d[2]))
            break
          }

          case 'hemisphere': {
            const h = parseNums(parts, 2)
            if (h) addHemisphere(ctx, h[0], Math.trunc(h[1]))
            break
          }

          case 'sphere': {
            const s = parseNums(parts, 2)
            if (s) addSphere(ctx, s[0], Math.trunc(s[1]))
            break
          }

          case 'tag': {
            const tag = parseInt(parts[1], 10)
            if (!Number.isNaN(tag)) {
              ctx.currentGroup.userData.rwx.tag = tag
            }
            break
          }
        }
      }
    } catch (err) {
      console.warn(`RWXLoader: failed to parse ${name}`, err)
      throw err
    }

    ctx.materialTracker.clearCurrentMaterialList()

    if (this.waitFullLoad) {
      Promise.all(ctx.loadingPromises).then(() => {
        onParse(this.flatten ? flattenGroup(ctx.rootGroup) : ctx.rootGroup)
      })
    } else {
      onParse(this.flatten ? flattenGroup(ctx.rootGroup) : ctx.rootGroup)
    }
  }
}

export default RWXLoader
