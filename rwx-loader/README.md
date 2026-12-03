# Lemuria | rwx-loader

This library is a TypeScript rewrite based on [three-rwx-loader](https://github.com/Blaxar/three-rwx-loader) by Julien 'Blaxar' Bardagi.

It loads [RenderWare script (`.rwx`)](https://wiki.activeworlds.com/index.php?title=RWX) 3D models into Three.js objects, including materials, masks, primitives, prototypes, clump tags, and geometry flattening.

This package replaces a growing `patch-package` diff against `three-rwx-loader` that had become difficult to maintain, while bringing:

- **Performance**: `ImageBitmapLoader`, asynchronous `.zip` mask decompression via `fflate`, shared texture/mask caching, regex-free command parsing, and material-deduplicated `flattenGroup()` compatible with recent Three.js releases.
- **Codebase consistency**: strict TypeScript, native ESM, modular architecture, and Vitest test coverage aligned with the rest of Lemuria.

## Benchmarks

Measured on a real-world corpus of **3,666 Active Worlds `.rwx` models** (59.9 MB, 1.83M lines) preloaded in memory, with `enableTextures = false`, shared `RWXMaterialManager`, and `flattenGroup()` enabled (Node.js v24.22.1, Linux x64, Intel Core i5-6300HQ, average of 3 runs after warmup in isolated processes):

| Metric | `three-rwx-loader` (0.14.0) | `@lemuria/rwx-loader` | Gain |
| --- | ---: | ---: | ---: |
| Total time (avg) | 8,791 ms | 3,458 ms | **2.54× faster** (-60.7%) |
| Throughput | 6.8 MB/s (417 files/s) | 17.3 MB/s (1,060 files/s) | **2.54×** |
| Per-file median | 0.18 ms | 0.09 ms | **1.96×** |
| Per-file p95 | 10.57 ms | 3.82 ms | **2.77×** |
| Per-file p99 | 33.72 ms | 11.39 ms | **2.96×** |
| Slowest file | 204.3 ms | 100.2 ms | **2.04×** |

*(CPU parsing, triangulation, geometry/material building, and flattening only — excludes browser-side gains from `ImageBitmapLoader` off-main-thread decoding and shared texture/mask caching.)*

## Usage

```ts
import * as fflate from 'fflate'
import {LoadingManager} from 'three'
import RWXLoader, {flattenGroup, RWXMaterialManager} from '@lemuria/rwx-loader'

const materialManager = new RWXMaterialManager('/textures', {fflate})

const loader = new RWXLoader(new LoadingManager())
  .setRWXMaterialManager(materialManager)
  .setPath('/rwx')
  .setResourcePath('/textures')

loader.load('object.rwx', (rwx) => {
  const mesh = flattenGroup(rwx)
  scene.add(mesh)
})
```
