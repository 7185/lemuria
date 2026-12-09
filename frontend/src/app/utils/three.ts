import type {Group, Material, Object3D} from 'three'
import {LineSegments, Mesh, Sprite, Vector3} from 'three'

export const ZERO_VEC = new Vector3()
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
 * Get all children objects recursively
 * @param object Object3D to traverse
 * @param children Array of the children (empty by default)
 * @returns Array of children
 */
export const getMeshes = (object: Object3D, children: Mesh[] = []) => {
  if (object instanceof Mesh) {
    children.push(object)
  }
  object.children.forEach((child) => {
    if (child instanceof Mesh) {
      children.push(child)
    }
    if (child.children.length > 0) {
      getMeshes(child, children)
    }
  })
  return children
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
