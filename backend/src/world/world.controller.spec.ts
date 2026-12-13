import {BadRequestException, NotFoundException} from '@nestjs/common'
import {Test, TestingModule} from '@nestjs/testing'
import {AuthModule} from '../auth/auth.module.js'
import {User} from '../user/user.js'
import {UserModule} from '../user/user.module.js'
import {UserService} from '../user/user.service.js'
import {WorldController} from './world.controller.js'
import {World} from './world.js'
import {WorldService} from './world.service.js'

describe(WorldController.name, () => {
  let controller: WorldController
  const authUser = new User({id: 'dummy'})

  beforeAll(async () => {
    const mockWorldService = {
      getList: vi.fn().mockResolvedValue([{id: 1, name: 'Lemuria'}]),
      getWorld: vi.fn((id: number) =>
        Promise.resolve(
          id === 1
            ? new World({
                id: 1,
                name: 'Lemuria',
                welcome: 'Bienvenue sur Lemuria'
              })
            : new World()
        )
      ),
      getProps: vi
        .fn()
        .mockResolvedValue([[0, 0, 'tracteur1', 0, 0, 0, 0, 0, 0, null, null]]),
      getTerrainPage: vi.fn().mockResolvedValue({})
    }
    const mockUser = {
      authorizedUsers: new Map([
        [
          'dummy',
          new User({
            id: 'dummy',
            name: 'alice',
            world: 1,
            connected: true
          })
        ]
      ]),
      broadcastUserlist: () => Promise.resolve()
    }
    const module: TestingModule = await Test.createTestingModule({
      imports: [UserModule, AuthModule],
      controllers: [WorldController],
      providers: [{provide: WorldService, useValue: mockWorldService}]
    })
      .overrideProvider(UserService)
      .useValue(mockUser)
      .compile()

    controller = module.get<WorldController>(WorldController)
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
    it('should reject non-numeric world ids and unknown worlds', async () => {
      await expect(controller.worldGet(authUser, 'abc')).rejects.toThrow(
        BadRequestException
      )
      await expect(controller.worldProps('abc', {})).rejects.toThrow(
        BadRequestException
      )
      await expect(controller.worldTerrainPage('abc', {})).rejects.toThrow(
        BadRequestException
      )

      await expect(controller.worldGet(authUser, '999')).rejects.toThrow(
        NotFoundException
      )
    })

    it('should return world 1', async () => {
      expect(await controller.worldGet(authUser, '1')).toStrictEqual({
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
