import type {NodeResponse} from '@nestjs/platform-node'
import {UnauthorizedException} from '@nestjs/common'
import {JwtModule} from '@nestjs/jwt'
import {Test, TestingModule} from '@nestjs/testing'
import {config} from '../app.config.js'
import {UserController} from './user.controller.js'
import {User} from './user.js'
import {UserService} from './user.service.js'

describe(UserController.name, () => {
  let offlineController: UserController
  let controller: UserController

  beforeAll(async () => {
    const offlineModule: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({secret: config.secret})],
      controllers: [UserController],
      providers: [UserService]
    }).compile()

    offlineController = offlineModule.get<UserController>(UserController)

    const mockUser = {
      getUserFromAccessCookie: () => new User({id: 'dummy'}),
      getUserFromRefreshCookie: () => new User({id: 'dummy'})
    }
    const module: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({secret: config.secret})],
      controllers: [UserController],
      providers: [UserService]
    })
      .overrideProvider(UserService)
      .useValue(mockUser)
      .compile()

    controller = module.get<UserController>(UserController)
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })

  describe('authLogin', () => {
    it('should return username and id', () => {
      const responseMock = {cookie: vi.fn()} as unknown as NodeResponse
      expect(
        offlineController.authLogin(
          {
            login: '',
            password: 'P@$$w0rd!'
          },
          responseMock
        )
      ).toStrictEqual({
        name: expect.stringMatching('Anonymous[0-9a-f]{8}'),
        id: expect.stringMatching('[0-9a-f]{8}')
      })
    })

    it('should issue distinct access and refresh tokens that are not interchangeable', () => {
      const cookies: Record<string, string> = {}
      const responseMock = {
        cookie: vi.fn((name: string, value: string) => {
          cookies[name] = value
        })
      } as unknown as NodeResponse

      const user = offlineController.authLogin(
        {login: 'alice', password: 'secret'},
        responseMock
      )

      const accessToken = cookies[config.cookie.accessName]
      const refreshToken = cookies[config.cookie.refreshName]

      expect(
        offlineController.authSession(
          `${config.cookie.accessName}=${accessToken}`
        )
      ).toStrictEqual({id: user.id, name: 'alice'})
      expect(() =>
        offlineController.authSession(
          `${config.cookie.accessName}=${refreshToken}`
        )
      ).toThrow(UnauthorizedException)

      expect(
        offlineController.authRenew(
          `${config.cookie.refreshName}=${refreshToken}`,
          responseMock
        )
      ).toStrictEqual({id: user.id, name: 'alice'})
      expect(() =>
        offlineController.authRenew(
          `${config.cookie.refreshName}=${accessToken}`,
          responseMock
        )
      ).toThrow(UnauthorizedException)
    })

    it('should handle missing body and cap overly long logins', () => {
      const responseMock = {cookie: vi.fn()} as unknown as NodeResponse

      expect(
        offlineController.authLogin(undefined, responseMock)
      ).toStrictEqual({
        name: expect.stringMatching('Anonymous[0-9a-f]{8}'),
        id: expect.stringMatching('[0-9a-f]{8}')
      })

      const longUser = offlineController.authLogin(
        {login: '  ' + 'a'.repeat(50) + '  '},
        responseMock
      )
      expect(longUser.name).toBe('a'.repeat(32))
    })
  })

  describe('authSession', () => {
    it('should return 401', () => {
      expect(() => offlineController.authSession('cookie')).toThrow(
        UnauthorizedException
      )
    })

    it('should return 200', () => {
      expect(controller.authSession('cookie')).toStrictEqual({
        id: 'dummy',
        name: 'Anonymous'
      })
    })
  })

  describe('authLogout', () => {
    it('should clear both access and refresh cookies and logout via refresh cookie fallback', () => {
      const cookies: Record<string, string> = {}
      const responseMock = {
        cookie: vi.fn((name: string, value: string) => {
          cookies[name] = value
        }),
        clearCookie: vi.fn()
      } as unknown as NodeResponse

      offlineController.authLogin({login: 'bob', password: 'pw'}, responseMock)
      const refreshCookie = `${config.cookie.refreshName}=${cookies[config.cookie.refreshName]}`

      expect(
        offlineController.authLogout(refreshCookie, responseMock)
      ).toStrictEqual({})
      expect(responseMock.clearCookie).toHaveBeenCalledWith(
        config.cookie.accessName,
        expect.objectContaining({path: config.cookie.accessPath})
      )
      expect(responseMock.clearCookie).toHaveBeenCalledWith(
        config.cookie.refreshName,
        expect.objectContaining({path: config.cookie.refreshPath})
      )
      expect(() =>
        offlineController.authRenew(refreshCookie, responseMock)
      ).toThrow(UnauthorizedException)
    })
  })

  describe('authRenew', () => {
    it('should return 401', () => {
      const responseMock = {
        cookie: vi.fn()
      } as unknown as NodeResponse

      expect(() => offlineController.authRenew('cookie', responseMock)).toThrow(
        UnauthorizedException
      )
    })

    it('should return 200', () => {
      const responseMock = {
        cookie: vi.fn()
      } as unknown as NodeResponse

      expect(controller.authRenew('cookie', responseMock)).toStrictEqual({
        id: 'dummy',
        name: 'Anonymous'
      })
      expect(responseMock.cookie).toHaveBeenCalled()
    })
  })
})
