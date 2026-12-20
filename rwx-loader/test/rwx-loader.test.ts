import type {LineBasicMaterial} from 'three'
import {
  DoubleSide,
  FrontSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  NearestFilter,
  Texture
} from 'three'
import RWXLoader, {
  applyTextureToMat,
  cloneMaterialWithTexture,
  firstClumpName,
  flattenGroup,
  GeometrySampling,
  LightSampling,
  MaterialMode,
  pictureTag,
  RWXMaterial,
  RWXMaterialManager,
  RWXMaterialTracker,
  scaleGroupName,
  signTag,
  TextureAddressMode,
  TextureMode
} from '../src/index.ts'

function parseSync(loader: RWXLoader, rwx: string, name = 'test.rwx') {
  let result: Group | Mesh | null = null
  loader.parse(name, rwx, '/textures', (obj) => {
    result = obj
  })
  return result!
}

describe('RWXMaterial & RWXMaterialManager', () => {
  it('computes hex color, clones deeply, and produces stable signatures', () => {
    const mat = new RWXMaterial()
    mat.color = [1, 0.5, 0]
    expect(mat.getColorHexValue()).toBe(0xff7f00)

    const cloned = mat.clone()
    expect(cloned.getMatSignature()).toBe(mat.getMatSignature())

    cloned.color[0] = 0
    cloned.surface[0] = 1
    cloned.texturemodes.push(TextureMode.LIT)
    expect(mat.color[0]).toBe(1)
    expect(cloned.getMatSignature()).not.toBe(mat.getMatSignature())
  })

  it('deduplicates materials in RWXMaterialManager and advances animated textures', () => {
    const mgr = new RWXMaterialManager('/textures')
    const tracker = new RWXMaterialTracker(mgr)

    tracker.currentRWXMaterial.color = [1, 0, 0]
    const id0 = tracker.getCurrentMaterialID()
    expect(id0).toBe(0)
    expect(tracker.getCurrentMaterialID()).toBe(0)

    tracker.currentRWXMaterial.color = [0, 1, 0]
    tracker.cachedMaterialID = null
    const id1 = tracker.getCurrentMaterialID()
    expect(id1).toBe(1)

    tracker.currentRWXMaterial.color = [1, 0, 0]
    tracker.cachedMaterialID = null
    expect(tracker.getCurrentMaterialID()).toBe(0)

    tracker.commitMaterials()
    expect(tracker.getCommittedMaterialList()).toHaveLength(2)

    const tex = new Texture()
    tex.userData.animation = {yTiles: 4, yHeight: 0.25, step: 0}
    mgr.animatedTextures.add(tex)
    mgr.texturesNextFrame()
    expect(tex.userData.animation.step).toBe(1)
    expect(tex.offset.y).toBeCloseTo(0.5)

    mgr.clear()
    expect(mgr.threeMaterialMap.size).toBe(0)
    expect(mgr.animatedTextures.size).toBe(0)
  })
})

describe('RWXLoader', () => {
  it('parses basic clump with vertices, UVs, triangles, quads, and comments', () => {
    const rwx = `
      # Comment line
      ModelBegin
      ClumpBegin
        Color 1.0 0.5 0.0
        Vertex 0 0 0 UV 0 0 # inline comment
        Vertex 1 0 0 UV 1 0
        Vertex 1 1 0 UV 1 1
        Vertex 0 1 0 UV 0 1
        Quad 1 2 3 4
        Triangle 1 2 3
      ClumpEnd
      ModelEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group

    expect(root).toBeInstanceOf(Group)
    expect(root.userData.rwx.axisAlignment).toBe('none')

    const scaleGroup = root.getObjectByName(scaleGroupName) as Group
    expect(scaleGroup).toBeDefined()
    expect(scaleGroup.scale.x).toBe(10)

    const firstClump = root.getObjectByName(firstClumpName) as Group
    expect(firstClump).toBeDefined()
    expect(firstClump.children).toHaveLength(1)

    const mesh = firstClump.children[0] as Mesh
    expect(mesh).toBeInstanceOf(Mesh)
    expect(mesh.geometry.getAttribute('position').count).toBe(4)
    expect(mesh.geometry.getAttribute('uv').getY(2)).toBeCloseTo(0) // 1 - 1
    expect(mesh.geometry.getIndex()!.count).toBe(9) // 2 quad tris + 1 tri
    expect(Array.isArray(mesh.material)).toBe(true)
    expect((mesh.material as MeshPhongMaterial[])[0]).toBeInstanceOf(
      MeshPhongMaterial
    )
  })

  it('supports basic materials, material modes, opacity, surface, and axisalignment', () => {
    const rwx = `
      AxisAlignment zorienty
      ClumpBegin
        Opacity 0.5
        Surface 0.5 0.4 0.3
        Ambient 0.8
        Diffuse 0.2
        Specular 0.1
        MaterialMode double
        Collision off
        LightSampling vertex
        #! TextureAddressMode mirror
        TextureModes lit
        AddTextureMode foreshorten
        RemoveTextureMode lit
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 0 1 0
        Triangle 1 2 3
      ClumpEnd
    `
    const loader = new RWXLoader()
      .setEnableTextures(false)
      .setUseBasicMaterial(true)
      .setForceTextureFiltering(false)
    const root = parseSync(loader, rwx) as Group

    expect(root.userData.rwx.axisAlignment).toBe('zorienty')
    const mesh = root.getObjectByName(firstClumpName)!.children[0] as Mesh
    const mat = (mesh.material as MeshBasicMaterial[])[0]
    expect(mat).toBeInstanceOf(MeshBasicMaterial)
    expect(mat.transparent).toBe(true)
    expect(mat.depthWrite).toBe(false)
    expect(mesh.renderOrder).toBe(1)
    expect(mat.opacity).toBeCloseTo(0.5)
    expect(mat.side).toBe(DoubleSide)
    expect(mat.userData.collision).toBe(false)

    const rwxMat = mat.userData.rwx.material as RWXMaterial
    expect(rwxMat.lightsampling).toBe(LightSampling.VERTEX)
    expect(rwxMat.materialmode).toBe(MaterialMode.DOUBLE)
    expect(rwxMat.textureaddressmode).toBe(TextureAddressMode.MIRROR)
    expect(rwxMat.texturemodes).toEqual([TextureMode.FORESHORTEN])
  })

  it('handles wireframe triangles, quads, and polygons as batched LineSegments and preserves them in flattenGroup', () => {
    const rwx = `
      ClumpBegin
        Color 0 1 0
        Opacity 0.8
        GeometrySampling wireframe
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 1 1 0
        Vertex 0 1 0
        Vertex 0.5 1.5 0
        Quad 1 2 3 4
        Triangle 1 2 3
        Polygon 5 1 2 3 5 4
        GeometrySampling solid
        Color 1 0 0
        Opacity 1
        Triangle 1 2 3
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group
    const clump = root.getObjectByName(firstClumpName)!
    const lines = clump.children.find(
      (c) => c instanceof LineSegments
    ) as LineSegments
    expect(lines).toBeInstanceOf(LineSegments)
    // 4 quad edges + 3 triangle edges + 5 polygon edges = 12 edges = 24 vertices
    expect(lines.geometry.getAttribute('position').count).toBe(24)
    const lineMat = lines.material as LineBasicMaterial
    expect(lineMat.opacity).toBeCloseTo(0.8)
    expect(lineMat.transparent).toBe(true)

    const flat = flattenGroup(root)
    expect(flat.geometry.getIndex()!.count).toBe(3)
    expect(flat.children).toHaveLength(1)
    expect(flat.children[0]).toBeInstanceOf(LineSegments)
    expect(
      (flat.children[0] as LineSegments).geometry.getAttribute('position').count
    ).toBe(24)
  })

  it('handles transforms, prototypes, and clump tags', () => {
    const rwx = `
      ProtoBegin box
        ClumpBegin
          Block 1 2 3
        ClumpEnd
      ProtoEnd
      ClumpBegin
        Tag 1
        TransformBegin
          Translate 1 2 3
          Rotate 0 1 0 90
          Scale 2 2 2
          ProtoInstance box
          ProtoInstance nonexistent
        TransformEnd
        Identity
        Transform 1 0 0 0 0 1 0 0 0 0 1 0 5 6 7 0
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 0 1 0
        Triangle 1 2 3
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group
    const clump = root.getObjectByName(firstClumpName) as Group

    expect(clump.userData.rwx.tag).toBe(1)
    expect(clump.children.length).toBeGreaterThanOrEqual(2)
  })

  it('triangulates polygons with Earcut and Lawson edge-flipping', () => {
    const rwx = `
      ClumpBegin
        Vertex 0 0 0
        Vertex 2 0 0
        Vertex 2 2 0
        Vertex 1 1 0
        Vertex 0 2 0
        Polygon 5 1 2 3 4 5
      ClumpEnd
    `
    const delaunay = parseSync(
      new RWXLoader().setEnableTextures(false).setUseLawsonEdgeFlipping(true),
      rwx
    ) as Group
    const earcut = parseSync(
      new RWXLoader().setEnableTextures(false).setUseLawsonEdgeFlipping(false),
      rwx
    ) as Group

    const m1 = delaunay.getObjectByName(firstClumpName)!.children[0] as Mesh
    const m2 = earcut.getObjectByName(firstClumpName)!.children[0] as Mesh
    expect(m1.geometry.getIndex()!.count).toBe(9) // 5-gon = 3 triangles = 9 indices
    expect(m2.geometry.getIndex()!.count).toBe(9)
  })

  it('builds all RWX primitives (block, cone, cylinder, disc, hemisphere, sphere)', () => {
    const rwx = `
      ClumpBegin
        Block 1 1 1
        Cone 2 1 6
        Cone 2 1 2
        Cylinder 2 1 0.5 6
        Cylinder 2 1 0.5 2
        Disc 0 1 6
        Disc 0 1 2
        Hemisphere 1 3
        Hemisphere 1 1
        Sphere 1 3
        Sphere 1 1
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group
    const clump = root.getObjectByName(firstClumpName) as Group
    expect(clump.children).toHaveLength(6)
    for (const child of clump.children) {
      const mesh = child as Mesh
      expect(mesh.geometry.getIndex()!.count).toBeGreaterThan(0)
    }
  })

  it('tracks sign/picture tags and remaps them cleanly in flattenGroup', () => {
    const rwx = `
      ClumpBegin
        Color 1 1 1
        Vertex 0 0 0 UV 0 0
        Vertex 2 0 0 UV 1 0
        Vertex 2 1 0 UV 1 1
        Vertex 0 1 0 UV 0 1
        Quad 1 2 3 4 Tag ${signTag}
        ClumpBegin
          Translate 0 2 0
          Color 1 1 1
          Vertex 0 0 0 UV 0 0
          Vertex 1 0 0 UV 1 0
          Vertex 1 1 0 UV 1 1
          Vertex 0 1 0 UV 0 1
          Quad 1 2 3 4 Tag ${pictureTag}
        ClumpEnd
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false).setFlatten(true)
    const mesh = parseSync(loader, rwx) as Mesh

    expect(mesh).toBeInstanceOf(Mesh)
    const tagged = mesh.userData.taggedMaterials as Record<string, number[]>
    expect(tagged[String(signTag)]).toHaveLength(1)
    expect(tagged[String(pictureTag)]).toHaveLength(1)

    const mats = mesh.material as MeshPhongMaterial[]
    const signMat = mats[tagged[String(signTag)][0]]
    expect(signMat.userData.ratio).toBeCloseTo(2)
    expect(signMat.side).toBe(FrontSide)
  })

  it('flattens nested groups and deduplicates shared materials', () => {
    const rwx = `
      ClumpBegin
        Color 0.5 0.5 0.5
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 0 1 0
        Triangle 1 2 3
        ClumpBegin
          Translate 2 0 0
          Vertex 0 0 0
          Vertex 1 0 0
          Vertex 0 1 0
          Triangle 1 2 3
        ClumpEnd
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group
    const flat = flattenGroup(root)

    expect(flat).toBeInstanceOf(Mesh)
    expect(flat.geometry.getAttribute('position').count).toBe(6)
    expect(flat.geometry.getIndex()!.count).toBe(6)
    expect(flat.material as MeshPhongMaterial[]).toHaveLength(1)
    expect(flat.geometry.groups).toHaveLength(1)
    expect(flat.userData.rwx.axisAlignment).toBe('none')
  })

  it('parses texture directive with mask, normal, specular, and null reset', () => {
    const mgr = new RWXMaterialManager('/textures')
    const rwx = `
      ClumpBegin
        Texture wall1 mask wall1m normal wall1n specular wall1s
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 0 1 0
        Triangle 1 2 3
        Texture null
        Triangle 1 2 3
      ClumpEnd
    `
    const loader = new RWXLoader()
      .setRWXMaterialManager(mgr)
      .setEnableTextures(true)
    const root = parseSync(loader, rwx) as Group
    const mesh = root.getObjectByName(firstClumpName)!.children[0] as Mesh
    const mats = mesh.material as MeshPhongMaterial[]
    expect(mats).toHaveLength(2)

    expect(mats[0].transparent).toBe(true)
    expect(mats[0].alphaTest).toBeGreaterThan(0)
    const texturedMat = mats[0].userData.rwx.material as RWXMaterial
    expect(texturedMat.texture).toBe('wall1')
    expect(texturedMat.mask).toBe('wall1m')
    expect(texturedMat.normalMap).toBe('wall1n')
    expect(texturedMat.specularMap).toBe('wall1s')

    const nullMat = mats[1].userData.rwx.material as RWXMaterial
    expect(nullMat.texture).toBeNull()
    expect(nullMat.mask).toBeNull()
    expect(nullMat.normalMap).toBeNull()
    expect(nullMat.specularMap).toBeNull()
    expect(nullMat.geometrysampling).toBe(GeometrySampling.SOLID)
  })

  it('updates cached texture filters via RWXMaterialManager.setTextureFiltering', async () => {
    const mgr = new RWXMaterialManager('/textures')
    const tex = new Texture()
    const mask = new Texture()
    const norm = new Texture()
    mgr.textureMap.set('tex_a_1000', Promise.resolve(tex))
    mgr.textureMap.set('mask_a_1000', Promise.resolve(mask))
    mgr.textureMap.set('norm_a_1000', Promise.resolve(norm))

    mgr.setTextureFiltering(false)
    await Promise.resolve()

    expect(tex.minFilter).toBe(LinearMipmapNearestFilter)
    expect(tex.magFilter).toBe(NearestFilter)
    expect(mask.minFilter).toBe(LinearMipmapNearestFilter)
    expect(mask.magFilter).toBe(NearestFilter)
    expect(norm.magFilter).toBe(LinearFilter)

    mgr.setTextureFiltering(true)
    await Promise.resolve()

    expect(tex.minFilter).toBe(LinearMipmapLinearFilter)
    expect(tex.magFilter).toBe(LinearFilter)
    expect(mask.minFilter).toBe(LinearMipmapLinearFilter)
    expect(mask.magFilter).toBe(LinearFilter)
  })

  it('tracks async textures and preserves lightsampling on Block primitives', async () => {
    const mgr = new RWXMaterialManager('/textures')
    const tex = new Texture()
    let resolveTex!: (t: Texture) => void
    mgr.textureMap.set(
      'tex_/textures/brick.jpg_1000',
      new Promise<Texture>((resolve) => {
        resolveTex = resolve
      })
    )

    const rwx = `
      ClumpBegin
        LightSampling Vertex
        Texture brick
        Block 1 1 1
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 0 1 0
        Triangle 1 2 3
      ClumpEnd
    `
    const loader = new RWXLoader()
      .setRWXMaterialManager(mgr)
      .setEnableTextures(true)
      .setWaitFullLoad(true)

    let loaded: Group | Mesh | null = null
    const done = new Promise<void>((resolve) => {
      loader.parse('block.rwx', rwx, '/textures', (obj) => {
        loaded = obj
        resolve()
      })
    })

    // onLoad must wait for the primitive's texture promise
    await Promise.resolve()
    expect(loaded).toBeNull()

    resolveTex(tex)
    await done

    const clump = (loaded! as Group).getObjectByName(firstClumpName)!
    const blockMesh = clump.children[0] as Mesh
    const triMesh = clump.children[1] as Mesh
    const blockMat = (blockMesh.material as MeshPhongMaterial[])[0]
    const triMat = (triMesh.material as MeshPhongMaterial[])[0]

    expect(blockMat.flatShading).toBe(true)
    expect(blockMat.map).toBe(tex)
    expect(triMat.flatShading).toBe(false)
    expect(triMat.map).toBe(tex)
  })

  it('renders wireframe Block primitives as LineSegments', () => {
    const rwx = `
      ClumpBegin
        GeometrySampling Wireframe
        Block 1 2 3
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group
    const clump = root.getObjectByName(firstClumpName)!
    expect(clump.children).toHaveLength(1)
    expect(clump.children[0]).toBeInstanceOf(LineSegments)
  })

  it('falls back to ratio 1 on signs with degenerate UVs', () => {
    const rwx = `
      ClumpBegin
        Vertex 0 0 0
        Vertex 2 0 0
        Vertex 2 1 0
        Vertex 0 1 0
        Quad 1 2 3 4 Tag ${signTag}
      ClumpEnd
    `
    const loader = new RWXLoader().setEnableTextures(false)
    const root = parseSync(loader, rwx) as Group
    const mesh = root.getObjectByName(firstClumpName)!.children[0] as Mesh
    const mats = mesh.material as MeshPhongMaterial[]
    const tagged = mesh.userData.taggedMaterials as Record<string, number[]>
    const signMat = mats[tagged[String(signTag)][0]]
    expect(signMat.userData.ratio).toBe(1)
  })

  it('disposes cached materials and textures on RWXMaterialManager.clear', async () => {
    const mgr = new RWXMaterialManager('/textures')
    const rwxMat = new RWXMaterial()
    mgr.addRWXMaterial(rwxMat)
    const pack = mgr.getThreeMaterialPack(rwxMat.getMatSignature())!
    const matDispose = vi.spyOn(pack.threeMat, 'dispose')

    const tex = new Texture()
    const texDispose = vi.spyOn(tex, 'dispose')
    let resolveTex!: (t: Texture) => void
    mgr.textureMap.set(
      'tex_a',
      new Promise<Texture | null>((resolve) => {
        resolveTex = resolve
      })
    )

    mgr.clear()
    mgr.animatedTextures.add(tex)
    resolveTex(tex)
    await Promise.resolve()

    expect(matDispose).toHaveBeenCalledTimes(1)
    expect(texDispose).toHaveBeenCalledTimes(1)
    expect(mgr.threeMaterialMap.size).toBe(0)
    expect(mgr.textureMap.size).toBe(0)
    expect(mgr.animatedTextures.size).toBe(0)
  })

  it('respects allowURLs and own extensions for normal and specular maps', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // suppress expected error log
    })
    const mgr = new RWXMaterialManager('/textures', {allowURLs: false})
    const rwxMat = new RWXMaterial()
    rwxMat.texture = 'albedo.png'
    rwxMat.normalMap = 'https://example.com/norm.png'
    rwxMat.specularMap = 'spec_map'
    mgr.addRWXMaterial(rwxMat)

    const keys = [...mgr.textureMap.keys()]
    expect(keys.some((k) => k.startsWith('norm_'))).toBe(false)
    expect(keys.some((k) => k.includes('/textures/spec_map.jpg'))).toBe(true)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('triangulates bent L-shaped polygons along the corner crease via Lawson flipping', () => {
    // 90-degree bent stair riser: Lawson flipping must choose
    // the 2-5 corner crease diagonal instead of Earcut's 1-3 diagonal across the corner
    const rwx = `
      ClumpBegin
        Vertex -.100 .00  .100
        Vertex  .100 .00  .100
        Vertex  .100 .00 -.100
        Vertex -.100 .05  .095
        Vertex  .095 .05  .095
        Vertex  .095 .05 -.100
        Polygon 6 1 2 3 6 5 4
      ClumpEnd
    `
    const mesh = parseSync(
      new RWXLoader()
        .setEnableTextures(false)
        .setUseLawsonEdgeFlipping(true)
        .setFlatten(true),
      rwx
    ) as Mesh
    const idx = Array.from(mesh.geometry.getIndex()!.array)
    expect(idx).toHaveLength(12) // 4 triangles
    const edges = new Set<string>()
    for (let i = 0; i < idx.length; i += 3) {
      for (let e = 0; e < 3; e++) {
        const u = idx[i + e]
        const v = idx[i + ((e + 1) % 3)]
        edges.add(u < v ? `${u}-${v}` : `${v}-${u}`)
      }
    }
    // Vertices 2 and 5 (0-based: 1 and 4) form the corner crease
    expect(edges.has('1-4')).toBe(true)
    // Vertices 1 and 3 (0-based: 0 and 2) must NOT be bridged across the corner
    expect(edges.has('0-2')).toBe(false)
  })

  it('preserves constrained hole bridges and handles cocircular vertices cleanly', () => {
    // Polygon with an inner hole connected by a zero-width bridge
    // plus a cocircular regular hexagon
    const rwx = `
      ClumpBegin
        Vertex 0 0 0
        Vertex 4 0 0
        Vertex 4 4 0
        Vertex 0 4 0
        Vertex 1 1 0
        Vertex 1 3 0
        Vertex 3 3 0
        Vertex 3 1 0
        Polygon 10 1 2 3 4 5 6 7 8 5 4
        Vertex 1 0 1
        Vertex 0.5 0.8660254 1
        Vertex -0.5 0.8660254 1
        Vertex -1 0 1
        Vertex -0.5 -0.8660254 1
        Vertex 0.5 -0.8660254 1
        Polygon 6 9 10 11 12 13 14
      ClumpEnd
    `
    const lawsonMesh = parseSync(
      new RWXLoader()
        .setEnableTextures(false)
        .setUseLawsonEdgeFlipping(true)
        .setFlatten(true),
      rwx
    ) as Mesh
    const earcutMesh = parseSync(
      new RWXLoader()
        .setEnableTextures(false)
        .setUseLawsonEdgeFlipping(false)
        .setFlatten(true),
      rwx
    ) as Mesh

    // 10-vertex bridged hole = 8 tris, 6-vertex hexagon = 4 tris -> 12 tris = 36 indices
    expect(lawsonMesh.geometry.getIndex()!.count).toBe(36)
    expect(earcutMesh.geometry.getIndex()!.count).toBe(36)
  })

  it('clones RWX materials with texture and manages external animated textures', async () => {
    const mgr = new RWXMaterialManager('/textures')
    const rwxMat = new RWXMaterial()
    rwxMat.collision = false
    rwxMat.ratio = 2
    mgr.addRWXMaterial(rwxMat)
    const orig = mgr.getThreeMaterialPack(rwxMat.getMatSignature())!
      .threeMat as MeshPhongMaterial

    const tex = new Texture()
    const cloned = cloneMaterialWithTexture(orig, tex)
    expect(cloned).not.toBe(orig)
    expect(cloned.map).toBe(tex)
    expect(cloned.color.getHex()).toBe(0xffffff)
    expect(cloned.userData.collision).toBe(false)
    expect(cloned.userData.ratio).toBe(2)
    expect(cloned.userData.rwx.material).toBe(orig.userData.rwx.material)

    expect(mgr.registerAnimatedTexture(tex, 64, 64)).toBe(false)
    expect(mgr.registerAnimatedTexture(tex, 64, 192)).toBe(true)
    expect(tex.repeat.y).toBeCloseTo(1 / 3)
    expect(tex.offset.y).toBeCloseTo(2 / 3)

    mgr.texturesNextFrame()
    expect(tex.offset.y).toBeCloseTo(1 / 3)

    mgr.unregisterAnimatedTexture(tex)
    mgr.texturesNextFrame()
    expect(tex.offset.y).toBeCloseTo(1 / 3)

    const loaded = await mgr.loadTexture('null')
    expect(loaded).toEqual({map: null, alphaMap: null})
  })

  it('splits quads along the shorter diagonal and flips winding on mirrored flattenGroup', () => {
    // Diamond quad: AC is short (length 0.2), BD is long (length 2.0)
    const quadRwx = `
      ClumpBegin
        Vertex 0 0.1 0
        Vertex 1 0 0
        Vertex 0 -0.1 0
        Vertex -1 0 0
        Quad 1 2 3 4
      ClumpEnd
    `
    const quadMesh = parseSync(
      new RWXLoader().setEnableTextures(false).setFlatten(true),
      quadRwx
    ) as Mesh
    // Shorter diagonal AC (0-2) produces triangles (0,1,2) and (0,2,3)
    expect(Array.from(quadMesh.geometry.getIndex()!.array)).toEqual([
      0, 1, 2, 0, 2, 3
    ])

    // Negative scale on a Clump should keep outward (+Z) normal after flattenGroup
    const mirrorRwx = `
      Scale -1 1 1
      ClumpBegin
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 0 1 0
        Triangle 1 2 3
      ClumpEnd
    `
    const flatMirror = parseSync(
      new RWXLoader().setEnableTextures(false).setFlatten(true),
      mirrorRwx
    ) as Mesh
    const normals = flatMirror.geometry.getAttribute('normal')
    expect(normals.getZ(0)).toBeGreaterThan(0.99)
  })

  it('rotates around arbitrary axes, tags polygons under vertex lighting, and avoids phantom materials', () => {
    // Rotate 180 deg around diagonal axis (1, 1, 0): (1, 0, 0) -> (0, 1, 0)
    const rotRwx = `
      ClumpBegin
        Rotate 1 1 0 180
        Vertex 1 0 0
        Vertex 0 1 0
        Vertex 0 0 1
        Triangle 1 2 3
      ClumpEnd
    `
    const rotMesh = parseSync(
      new RWXLoader().setEnableTextures(false).setFlatten(true),
      rotRwx
    ) as Mesh
    const pos = rotMesh.geometry.getAttribute('position')
    expect(pos.getX(0)).toBeCloseTo(0)
    expect(pos.getY(0)).toBeCloseTo(10)
    expect(pos.getZ(0)).toBeCloseTo(0)

    // Tagged polygon under LightSampling Vertex should tag the actual rendered material with no phantom extra
    const polyRwx = `
      ClumpBegin
        LightSampling Vertex
        Vertex 0 0 0
        Vertex 1 0 0
        Vertex 1 1 0
        Vertex 0 1 0
        Vertex 0.5 1.5 0
        Polygon 5 1 2 3 4 5 tag 200
      ClumpEnd
    `
    const polyMesh = parseSync(
      new RWXLoader().setEnableTextures(false).setFlatten(true),
      polyRwx
    ) as Mesh
    expect(polyMesh.material as MeshPhongMaterial[]).toHaveLength(1)
    expect(polyMesh.userData.taggedMaterials['200']).toEqual([0])
  })

  it('produces monotonic V UVs on Hemisphere and Sphere and handles dots in paths', () => {
    const rwx = `
      ClumpBegin
        Hemisphere 1 3
      ClumpEnd
      ClumpBegin
        Sphere 1 3
      ClumpEnd
    `
    const root = parseSync(
      new RWXLoader().setEnableTextures(false),
      rwx
    ) as Group
    const meshes: Mesh[] = []
    root.traverse((c) => {
      if (c instanceof Mesh) meshes.push(c)
    })
    expect(meshes).toHaveLength(2)
    for (const m of meshes) {
      const uv = m.geometry.getAttribute('uv')
      for (let i = 0; i < uv.count; i++) {
        expect(uv.getY(i)).toBeGreaterThanOrEqual(0)
        expect(uv.getY(i)).toBeLessThanOrEqual(1)
      }
      // Last vertex (north pole) has v = 0, first vertex (base / south pole) has v = 1
      expect(uv.getY(0)).toBeCloseTo(1)
      expect(uv.getY(uv.count - 1)).toBeCloseTo(0)
    }

    // Rejected mask URL must not mark material transparent or skip normal map
    const mgr = new RWXMaterialManager('/textures', {allowURLs: false})
    const normTex = new Texture()
    mgr.textureMap.set('norm_/textures/n1.jpg', Promise.resolve(normTex))
    const target: {
      map?: Texture | null
      alphaMap?: Texture | null
      normalMap?: Texture | null
      transparent?: boolean
      userData: Record<string, unknown>
    } = {transparent: false, userData: {rwx: {}}}
    const loadingPromises: Promise<Texture | null>[] = []
    applyTextureToMat(target, '/textures', 'dir.v1/wall', {
      maskName: 'https://evil.example/mask.zip',
      normalName: 'n1',
      allowURLs: false,
      loadingPromises,
      textureMap: mgr.textureMap
    })
    expect(target.transparent).toBe(false)
    expect(mgr.textureMap.has('tex_/textures/dir.v1/wall.jpg_1000')).toBe(true)
  })
})
