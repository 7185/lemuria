import {JwtModule, JwtService} from '@nestjs/jwt'
import {Test, TestingModule} from '@nestjs/testing'
import {config} from '../app.config.js'
import {UserService} from '../user/user.service.js'
import {AuthService} from './auth.service.js'

describe(AuthService.name, () => {
  let authService: AuthService
  let userService: UserService
  let jwtService: JwtService

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({secret: config.secret})],
      providers: [AuthService, UserService]
    }).compile()

    authService = module.get<AuthService>(AuthService)
    userService = module.get<UserService>(UserService)
    jwtService = module.get<JwtService>(JwtService)
  })

  it('should be defined', () => {
    expect(authService).toBeDefined()
  })

  it('should enforce JWT token type for access and refresh cookies', () => {
    const alice = userService.login('alice')
    const accessToken = authService.signAccessToken(alice.id)
    const refreshToken = authService.signRefreshToken(alice.id)
    const untypedToken = jwtService.sign({id: alice.id})

    expect(
      authService.getUserFromAccessCookie(
        `${config.cookie.accessName}=${accessToken}`
      ).id
    ).toBe(alice.id)
    expect(
      authService.getUserFromAccessCookie(
        `${config.cookie.accessName}=${refreshToken}`
      ).id
    ).toBeNull()
    expect(
      authService.getUserFromAccessCookie(
        `${config.cookie.accessName}=${untypedToken}`
      ).id
    ).toBeNull()

    expect(
      authService.getUserFromRefreshCookie(
        `${config.cookie.refreshName}=${refreshToken}`
      ).id
    ).toBe(alice.id)
    expect(
      authService.getUserFromRefreshCookie(
        `${config.cookie.refreshName}=${accessToken}`
      ).id
    ).toBeNull()
    expect(
      authService.getUserFromRefreshCookie(
        `${config.cookie.refreshName}=${untypedToken}`
      ).id
    ).toBeNull()
  })
})
