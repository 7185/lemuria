import {CACHE_MANAGER} from '@nestjs/cache-manager'
import {Test, TestingModule} from '@nestjs/testing'
import {DbService} from '../db/db.service.js'
import {decodeTerrainPage, WorldService} from './world.service.js'

describe(WorldService.name, () => {
  let service: WorldService

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorldService,
        DbService,
        {provide: CACHE_MANAGER, useFactory: vi.fn()}
      ]
    }).compile()

    service = module.get<WorldService>(WorldService)
  })

  it('should be defined', () => {
    expect(service).toBeDefined()
  })

  describe('decodeTerrainPage', () => {
    it('should decode elevation rows into sparse cell entries and skip 0/0', () => {
      expect(
        decodeTerrainPage([
          {
            node_x: 2,
            node_z: 1,
            radius: 1,
            textures: '0 3 0 5',
            heights: '0 100 50 0'
          }
        ])
      ).toStrictEqual({
        131: [3, 100],
        258: [0, 50],
        259: [5, 0]
      })
    })

    it('should fall back to first texture/height when arrays are shorter than node area', () => {
      expect(
        decodeTerrainPage([
          {
            node_x: 0,
            node_z: 0,
            radius: 1,
            textures: '7',
            heights: '10 20'
          }
        ])
      ).toStrictEqual({
        0: [7, 10],
        1: [7, 20],
        128: [7, 10],
        129: [7, 10]
      })
    })

    it('should ignore rows with empty textures or heights', () => {
      expect(
        decodeTerrainPage([
          {node_x: 0, node_z: 0, radius: 1, textures: '', heights: '10'},
          {node_x: 0, node_z: 0, radius: 1, textures: '1', heights: null}
        ])
      ).toStrictEqual({})
    })
  })
})
