import type {NodeResponse} from '@nestjs/platform-node'
import {JwtModule} from '@nestjs/jwt'
import {Test, TestingModule} from '@nestjs/testing'
import {config} from '../app.config.js'
import {User} from '../user/user.js'
import {UserService} from '../user/user.service.js'
import {AuthController} from './auth.controller.js'
import {AuthService} from './auth.service.js'

describe(AuthController.name, () => {
  let controller: AuthController
  let authService: AuthService

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({secret: config.secret})],
      controllers: [AuthController],
      providers: [AuthService, UserService]
    }).compile()

    controller = module.get<AuthController>(AuthController)
    authService = module.get<AuthService>(AuthService)
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })

  describe('authLogin', () => {
    it('should return username and id', () => {
      const responseMock = {cookie: vi.fn()} as unknown as NodeResponse
      expect(
        controller.authLogin(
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

      const user = controller.authLogin(
        {login: 'alice', password: 'secret'},
        responseMock
      )

      const accessToken = cookies[config.cookie.accessName]
      const refreshToken = cookies[config.cookie.refreshName]

      expect(
        authService.getUserFromAccessCookie(
          `${config.cookie.accessName}=${accessToken}`
        ).id
      ).toBe(user.id)
      expect(
        authService.getUserFromAccessCookie(
          `${config.cookie.accessName}=${refreshToken}`
        ).id
      ).toBeNull()
      expect(
        authService.getUserFromRefreshCookie(
          `${config.cookie.refreshName}=${refreshToken}`
        ).id
      ).toBe(user.id)
      expect(
        authService.getUserFromRefreshCookie(
          `${config.cookie.refreshName}=${accessToken}`
        ).id
      ).toBeNull()
    })

    it('should handle missing body and cap overly long logins', () => {
      const responseMock = {cookie: vi.fn()} as unknown as NodeResponse

      expect(controller.authLogin(undefined, responseMock)).toStrictEqual({
        name: expect.stringMatching('Anonymous[0-9a-f]{8}'),
        id: expect.stringMatching('[0-9a-f]{8}')
      })

      const longUser = controller.authLogin(
        {login: '  ' + 'a'.repeat(50) + '  '},
        responseMock
      )
      expect(longUser.name).toBe('a'.repeat(32))
    })
  })

  describe('authSession', () => {
    it('should return current user id and name', () => {
      expect(controller.authSession(new User({id: 'dummy'}))).toStrictEqual({
        id: 'dummy',
        name: 'Anonymous'
      })
    })
  })

  describe('authLogout', () => {
    it('should clear both access and refresh cookies and invalidate the session', () => {
      const cookies: Record<string, string> = {}
      const responseMock = {
        cookie: vi.fn((name: string, value: string) => {
          cookies[name] = value
        }),
        clearCookie: vi.fn()
      } as unknown as NodeResponse

      controller.authLogin({login: 'bob', password: 'pw'}, responseMock)
      const accessCookie = `${config.cookie.accessName}=${cookies[config.cookie.accessName]}`
      const refreshCookie = `${config.cookie.refreshName}=${cookies[config.cookie.refreshName]}`

      expect(controller.authLogout(accessCookie, responseMock)).toStrictEqual(
        {}
      )
      expect(responseMock.clearCookie).toHaveBeenCalledWith(
        config.cookie.accessName,
        expect.objectContaining({path: config.cookie.accessPath})
      )
      expect(responseMock.clearCookie).toHaveBeenCalledWith(
        config.cookie.refreshName,
        expect.objectContaining({path: config.cookie.refreshPath})
      )
      expect(authService.getUserFromRefreshCookie(refreshCookie).id).toBeNull()
    })
  })

  describe('authRenew', () => {
    it('should issue a new access cookie and return user id and name', () => {
      const responseMock = {
        cookie: vi.fn()
      } as unknown as NodeResponse

      expect(
        controller.authRenew(new User({id: 'dummy'}), responseMock)
      ).toStrictEqual({
        id: 'dummy',
        name: 'Anonymous'
      })
      expect(responseMock.cookie).toHaveBeenCalledWith(
        config.cookie.accessName,
        expect.any(String),
        expect.objectContaining({path: config.cookie.accessPath})
      )
    })
  })
})
