import {JwtModule, JwtService} from '@nestjs/jwt'
import {Test, TestingModule} from '@nestjs/testing'
import {config} from '../app.config.js'
import {UserService} from '../user/user.service.js'
import {extractCookie} from '../utils/utils.js'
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

  it('should enforce JWT token type for access and refresh tokens', () => {
    const alice = userService.login('alice')
    const accessToken = authService.signToken(alice.id, 'access')
    const refreshToken = authService.signToken(alice.id, 'refresh')
    const untypedToken = jwtService.sign({id: alice.id})

    expect(authService.getUserFromToken(accessToken, 'access')?.id).toBe(
      alice.id
    )
    expect(authService.getUserFromToken(refreshToken, 'access')).toBeNull()
    expect(authService.getUserFromToken(untypedToken, 'access')).toBeNull()
    expect(authService.getUserFromToken(null, 'access')).toBeNull()

    expect(authService.getUserFromToken(refreshToken, 'refresh')?.id).toBe(
      alice.id
    )
    expect(authService.getUserFromToken(accessToken, 'refresh')).toBeNull()
    expect(authService.getUserFromToken(untypedToken, 'refresh')).toBeNull()
  })

  it('should extract exact cookie names without matching suffixes', () => {
    const name = config.cookie.accessName
    expect(extractCookie(undefined, name)).toBeNull()
    expect(extractCookie(`evil_${name}=bad`, name)).toBeNull()
    expect(extractCookie(`evil_${name}=bad; ${name}=good`, name)).toBe('good')
    expect(extractCookie(`${name}=a=b; other=1`, name)).toBe('a=b')
  })
})
