export type {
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
export {
  defaultAlphaTest,
  firstClumpName,
  GeometrySampling,
  LightSampling,
  MaterialMode,
  pictureTag,
  scaleGroupName,
  signTag,
  TextureAddressMode,
  TextureMode
} from './constants.ts'
export {flattenGroup} from './flatten.ts'
export {default, RWXLoader} from './loader.ts'
export {
  applyTextureToMat,
  cloneMaterialWithTexture,
  makeThreeMaterial,
  RWXMaterial,
  RWXMaterialManager,
  RWXMaterialTracker
} from './material.ts'
