import type {Group, Material, Object3D, Texture} from 'three'
import {
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  LineSegments,
  Mesh,
  NearestFilter,
  Sprite,
  Vector3
} from 'three'

export const X_AXIS = new Vector3(1, 0, 0)
export const Y_AXIS = new Vector3(0, 1, 0)
export const Z_AXIS = new Vector3(0, 0, 1)

/**
 * Find objects by userData attribute
 * @param node The node to traverse
 * @param key Which attribute to look for (e.g. name)
 * @param value The value to search
 * @returns List of matching objects
 */
export const getObjectsByUserData = (
  node: Object3D,
  key: string,
  value: string
) => {
  const objs: Object3D[] = []
  node.traverse((obj: Object3D) => {
    if (obj.userData[key] === value) {
      objs.push(obj)
    }
  })
  return objs
}

/**
 * Check whether an object or any ancestor up to root carries the given RWX clump tag
 */
export const hasClumpTag = (
  child: Object3D,
  root: Object3D,
  tag: number
): boolean => {
  let node: Object3D | null = child
  while (node != null) {
    if (node.userData.rwx?.tag === tag) {
      return true
    }
    if (node === root) {
      break
    }
    node = node.parent
  }
  return false
}

/**
 * Check whether any node in the subtree carries an RWX clump tag
 */
export const hasAnyClumpTag = (root: Object3D): boolean => {
  let found = false
  root.traverse((child: Object3D) => {
    if (!found && child.userData.rwx?.tag) {
      found = true
    }
  })
  return found
}

/**
 * Apply linear or nearest texture filtering
 */
export const applyTextureFiltering = (texture: Texture, filtering: boolean) => {
  texture.minFilter = filtering
    ? LinearMipmapLinearFilter
    : LinearMipmapNearestFilter
  texture.magFilter = filtering ? LinearFilter : NearestFilter
  texture.needsUpdate = true
}

/**
 * Dispose the material and its textures
 * @param material Material to dispose of
 * @param ownedOnly When true, only dispose per-instance materials marked with userData.owned
 */
export const disposeMaterial = (material: Material, ownedOnly = false) => {
  if (ownedOnly && material.userData?.owned !== true) {
    return
  }
  const m = material as Material & {
    map?: {dispose(): void} | null
    alphaMap?: {dispose(): void} | null
    specularMap?: {dispose(): void} | null
    normalMap?: {dispose(): void} | null
  }
  m.map?.dispose()
  if (!ownedOnly) {
    m.alphaMap?.dispose()
    m.specularMap?.dispose()
    m.normalMap?.dispose()
  }
  material.dispose()
}

/**
 * Dispose all geometries from this group
 * @param group
 */
export const disposeGroupGeometries = (group: Group) => {
  group.traverse((child: Object3D) => {
    if (child instanceof Mesh || child instanceof LineSegments) {
      child.geometry.dispose()
    }
  })
}

/**
 * Dispose materials from this group
 * @param group
 * @param ownedOnly When true, only dispose per-instance materials marked with userData.owned
 */
export const disposeGroupMaterials = (group: Group, ownedOnly = false) => {
  group.traverse((child: Object3D) => {
    if (
      child instanceof Mesh ||
      child instanceof LineSegments ||
      child instanceof Sprite
    ) {
      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material]
      for (const m of materials) {
        disposeMaterial(m, ownedOnly)
      }
    }
  })
}
