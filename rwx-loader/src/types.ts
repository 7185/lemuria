import type {
  BufferGeometry,
  Group,
  LineBasicMaterial,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  Texture,
  Wrapping
} from 'three'
import type {
  GeometrySampling,
  LightSampling,
  MaterialMode,
  TextureAddressMode,
  TextureMode
} from './constants.ts'
import type {RWXMaterial, RWXMaterialTracker} from './material.ts'

export type LightSamplingValue =
  (typeof LightSampling)[keyof typeof LightSampling]
export type GeometrySamplingValue =
  (typeof GeometrySampling)[keyof typeof GeometrySampling]
export type TextureModeValue = (typeof TextureMode)[keyof typeof TextureMode]
export type MaterialModeValue = (typeof MaterialMode)[keyof typeof MaterialMode]
export type TextureAddressModeValue =
  (typeof TextureAddressMode)[keyof typeof TextureAddressMode]

export type RWXThreeMaterial = MeshBasicMaterial | MeshPhongMaterial

export interface TextureAnimation {
  yTiles: number
  yHeight: number
  step: number
}

export interface TextureTarget {
  map?: Texture | null
  alphaMap?: Texture | null
  normalMap?: Texture | null
  specularMap?: Texture | null
  alphaTest?: number
  transparent?: boolean
  needsUpdate?: boolean
  userData: {
    rwx?: {
      animation?: TextureAnimation
      maskAnimation?: TextureAnimation
      [key: string]: unknown
    }
    [key: string]: unknown
  }
}

export interface ThreeMaterialPack {
  threeMat: RWXThreeMaterial
  loadingPromises: Promise<Texture | null>[]
  signature?: string
}

export interface FflateLike {
  unzip: (
    data: Uint8Array,
    cb: (err: Error | null, data: Record<string, Uint8Array>) => void
  ) => void
}

export interface RWXMaterialManagerOptions {
  textureExtension?: string
  maskExtension?: string
  fflate?: FflateLike | null
  useBasicMaterial?: boolean
  alphaTest?: number
  allowURLs?: boolean
  textureFiltering?: boolean | null
}

export interface MakeMaterialOptions extends RWXMaterialManagerOptions {
  textureMap?: Map<string, Promise<Texture | null>>
  animatedTextures?: Set<Texture> | null
}

export interface ApplyTextureOptions {
  textureExtension?: string
  maskName?: string | null
  maskExtension?: string
  specularName?: string | null
  normalName?: string | null
  fflate?: FflateLike | null
  loadingPromises?: Promise<Texture | null>[]
  textureWrapping?: Wrapping
  alphaTest?: number
  textureFiltering?: boolean
  allowURLs?: boolean
  textureMap?: Map<string, Promise<Texture | null>>
  animatedTextures?: Set<Texture> | null
}

export interface WireframeBucket {
  positions: number[]
  material: LineBasicMaterial
}

export interface ParseContext {
  rootGroup: Group
  currentGroup: Group
  transformSaves: Matrix4[]
  materialStack: RWXMaterial[]
  currentTransform: Matrix4
  currentBufferGeometry: BufferGeometry
  currentBufferVertices: number[]
  currentBufferUVs: number[]
  currentBufferFaces: number[]
  currentBufferFaceCount: number
  currentBufferGroupFirstFaceID: number
  previousMaterialID: number | null
  wireframeBuckets: Map<string, WireframeBucket>
  rwxPrototypes: Map<string, Group>
  loadingPromises: Promise<Texture | null>[]
  materialTracker: RWXMaterialTracker
  taggedMaterials: Record<string, number[]>
  quadRatioHint: number | null
  triangleRatioHint: number | null
  forceEarcut: boolean
  verboseWarning: boolean
  objectName: string
  correctInvalidNormals: boolean
}

export interface FlattenContext {
  bufferGeometry: BufferGeometry
  positions: number[]
  uvs: number[]
  materials: Material[]
  materialMap: Map<Material, number>
  materialBuckets: number[][]
  lineBuckets: Map<string, WireframeBucket>
  taggedMaterials: Record<string, number[]>
  meshFilter: (mesh: Mesh) => boolean
  groupFilter: (group: Group) => boolean
}
