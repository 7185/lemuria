export const LightSampling = {
  FACET: 1,
  VERTEX: 2
} as const

export const GeometrySampling = {
  POINTCLOUD: 1,
  WIREFRAME: 2,
  SOLID: 3
} as const

export const TextureMode = {
  LIT: 1,
  FORESHORTEN: 2,
  FILTER: 3
} as const

export const MaterialMode = {
  NONE: 0,
  NULL: 1,
  DOUBLE: 2
} as const

export const TextureAddressMode = {
  WRAP: 0,
  MIRROR: 1,
  CLAMP: 2
} as const

export const signTag = 100
export const pictureTag = 200

export const glossRatio = 0.1
export const defaultAlphaTest = 0.2
export const defaultSurface: readonly [number, number, number] = [0.69, 0, 0]

export const urlRegex = /^https?:\/\//i
export const extensionRegex = /^(.*)(\.[^\\/]+)$/i
export const isAlphaExtensionRegex = /^\.(tiff|png|webp|gif)$/i
export const spacesRegex = / +/

export const firstClumpName = 'rwx-first-clump'
export const scaleGroupName = 'rwx-scale-group'
