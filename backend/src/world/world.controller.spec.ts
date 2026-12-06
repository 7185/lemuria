import {CACHE_MANAGER} from '@nestjs/cache-manager'
import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException
} from '@nestjs/common'
import {Test, TestingModule} from '@nestjs/testing'
import {DbService} from '../db/db.service.js'
import {prop, world} from '../db/schema.js'
import {User} from '../user/user.js'
import {UserModule} from '../user/user.module.js'
import {UserService} from '../user/user.service.js'
import {WorldController} from './world.controller.js'
import {WorldService} from './world.service.js'

describe(WorldController.name, () => {
  let controller: WorldController
  let offlineController: WorldController

  beforeAll(async () => {
    const mockDb = {
      db: {
        select: () => ({
          from: (table: unknown) => {
            if (table === world) {
              const rows = [
                {
                  id: 1,
                  name: 'Lemuria',
                  data: '{"welcome": "Bienvenue sur Lemuria"}'
                }
              ]
              return Object.assign(Promise.resolve(rows), {
                where: () => ({limit: () => Promise.resolve(rows)})
              })
            }
            if (table === prop) {
              return {
                where: () =>
                  Promise.resolve([
                    {
                      id: 0,
                      date: 0,
                      name: 'tracteur1',
                      x: 0,
                      y: 0,
                      z: 0,
                      pi: 0,
                      ya: 0,
                      ro: 0,
                      desc: null,
                      act: null
                    }
                  ])
              }
            }
            return {where: () => Promise.resolve([])}
          }
        })
      }
    }
    const mockUser = {
      authorizedUsers: new Set([
        new User({
          id: 'dummy',
          name: 'alice',
          world: 1,
          connected: true
        })
      ]),
      getUserFromAccessCookie: () => new User({id: 'dummy'}),
      broadcastUserlist: () => Promise.resolve()
    }
    const module: TestingModule = await Test.createTestingModule({
      imports: [UserModule],
      controllers: [WorldController],
      providers: [
        WorldService,
        DbService,
        {
          provide: CACHE_MANAGER,
          useValue: {get: () => null, set: () => vi.fn()}
        }
      ]
    })
      .overrideProvider(DbService)
      .useValue(mockDb)
      .overrideProvider(UserService)
      .useValue(mockUser)
      .compile()

    controller = module.get<WorldController>(WorldController)

    const mockUserWithNullId = {
      getUserFromAccessCookie: () => new User({id: null})
    }
    const offlineModule: TestingModule = await Test.createTestingModule({
      imports: [UserModule],
      controllers: [WorldController],
      providers: [
        WorldService,
        DbService,
        {
          provide: CACHE_MANAGER,
          useValue: {get: () => null, set: () => vi.fn()}
        }
      ]
    })
      .overrideProvider(UserService)
      .useValue(mockUserWithNullId)
      .compile()

    offlineController = offlineModule.get<WorldController>(WorldController)
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })

  describe('worldList', () => {
    it('should return world list', async () => {
      expect(await controller.worldList()).toStrictEqual([
        {id: 1, name: 'Lemuria', users: 1}
      ])
    })
  })

  describe('worldGet', () => {
    it('should return none', async () => {
      await expect(offlineController.worldGet('cookie', '1')).rejects.toThrow(
        UnauthorizedException
      )
    })

    it('should reject non-numeric world ids and unknown worlds', async () => {
      await expect(controller.worldGet('cookie', 'abc')).rejects.toThrow(
        BadRequestException
      )
      await expect(controller.worldProps('abc', {})).rejects.toThrow(
        BadRequestException
      )
      await expect(controller.worldTerrainPage('abc', {})).rejects.toThrow(
        BadRequestException
      )

      const getWorldSpy = vi
        .spyOn(controller['worldService'], 'getWorld')
        .mockResolvedValueOnce({id: null} as any)
      await expect(controller.worldGet('cookie', '999')).rejects.toThrow(
        NotFoundException
      )
      getWorldSpy.mockRestore()
    })

    it('should return world 1', async () => {
      expect(await controller.worldGet('cookie', '1')).toStrictEqual({
        entry: '0N 0W',
        gravity: 1,
        id: 1,
        name: 'Lemuria',
        welcome: 'Bienvenue sur Lemuria',
        sky: {
          skybox: '',
          top_color: [0, 0, 0],
          north_color: [0, 0, 0],
          east_color: [0, 0, 0],
          south_color: [0, 0, 0],
          west_color: [0, 0, 0],
          bottom_color: [0, 0, 0],
          clouds: {
            layer1: {
              texture: '',
              mask: '',
              tile: 1,
              speed_x: 0,
              speed_z: 0,
              opacity: 0
            },
            layer2: {
              texture: '',
              mask: '',
              tile: 1,
              speed_x: 0,
              speed_z: 0,
              opacity: 0
            },
            layer3: {
              texture: '',
              mask: '',
              tile: 1,
              speed_x: 0,
              speed_z: 0,
              opacity: 0
            }
          }
        },
        terrain: {
          enabled: false,
          ambient: 0.2,
          diffuse: 1,
          offset: 0
        },
        light: {
          dir: {x: -0.8, y: -0.5, z: -0.2},
          fog: {
            enabled: false,
            color: [0, 0, 127],
            min: 0,
            max: 120
          },
          amb_color: [255, 255, 255],
          dir_color: [255, 255, 255]
        },
        water: {
          enabled: false,
          color: [0, 0, 255],
          offset: -1,
          opacity: 180,
          texture_bottom: '',
          texture_top: '',
          under_view: 120
        }
      })
    })
  })

  describe('worldProps', () => {
    it('should return world 1 props in range', async () => {
      expect(
        await controller.worldProps('1', {
          min_x: '0',
          max_x: '0',
          min_z: '0',
          max_z: '0'
        })
      ).toStrictEqual({
        entries: [[0, 0, 'tracteur1', 0, 0, 0, 0, 0, 0, null, null]]
      })
    })

    it('should return all world 1 props', async () => {
      expect(await controller.worldProps('1', {})).toStrictEqual({
        entries: [[0, 0, 'tracteur1', 0, 0, 0, 0, 0, 0, null, null]]
      })
    })
  })

  describe('worldTerrainPage', () => {
    it('should return world 1 elev page', async () => {
      expect(
        await controller.worldTerrainPage('1', {
          page_x: '0',
          page_z: '0'
        })
      ).toStrictEqual({})
    })

    it('should return world 1 default 0 0 elev page', async () => {
      expect(
        await controller.worldTerrainPage('1', {
          page_x: '',
          page_z: ''
        })
      ).toStrictEqual({})
    })
  })
})
