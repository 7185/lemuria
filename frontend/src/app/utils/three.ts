import type {Group, LineBasicMaterial, MeshPhongMaterial, Object3D} from 'three'
import {LineSegments, Mesh, Vector3} from 'three'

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
 * Dispose the material
 * @param material Material to dispose of
 */
export const disposeMaterial = (
  material: MeshPhongMaterial | LineBasicMaterial
) => {
  if ('alphaMap' in material) {
    material.alphaMap?.dispose()
    material.specularMap?.dispose()
    material.map?.dispose()
    material.normalMap?.dispose()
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
 * Dispose all materials from this group
 * @param group
 */
export const disposeGroupMaterials = (group: Group) => {
  group.traverse((child: Object3D) => {
    if (child instanceof Mesh || child instanceof LineSegments) {
      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material]
      for (const m of materials) {
        disposeMaterial(m)
      }
    }
  })
}
