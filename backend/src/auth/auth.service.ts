import {Injectable} from '@nestjs/common'
import {JwtService} from '@nestjs/jwt'
import {config} from '../app.config.js'
import {User} from '../user/user.js'
import {UserService} from '../user/user.service.js'

@Injectable()
export class AuthService {
  private readonly cookieAccessRegex = new RegExp(
    `${config.cookie.accessName}=([^;]+)`
  )
  private readonly cookieRefreshRegex = new RegExp(
    `${config.cookie.refreshName}=([^;]+)`
  )

  constructor(
    private readonly jwtService: JwtService,
    private readonly userService: UserService
  ) {}

  signAccessToken(userId: string | null) {
    return this.jwtService.sign(
      {id: userId, type: 'access'},
      {expiresIn: config.cookie.accessExpires}
    )
  }

  signRefreshToken(userId: string | null) {
    return this.jwtService.sign(
      {id: userId, type: 'refresh'},
      {expiresIn: config.cookie.refreshExpires}
    )
  }

  getUserFromAccessCookie(cookie: string) {
    return this.getUserFromCookie(cookie, this.cookieAccessRegex, 'access')
  }

  getUserFromRefreshCookie(cookie: string) {
    return this.getUserFromCookie(cookie, this.cookieRefreshRegex, 'refresh')
  }

  private getUserFromCookie(
    cookie: string,
    regex: RegExp,
    expectedType: 'access' | 'refresh'
  ) {
    const authCookie = regex.exec(cookie)
    if (authCookie) {
      try {
        const payload = this.jwtService.verify(authCookie[1])
        if (payload['type'] !== expectedType) {
          return new User()
        }
        const user = this.userService.getUser(payload['id'])
        if (user.id != null) {
          user.lastSeen = Date.now()
        }
        return user
      } catch (_) {
        return new User()
      }
    }
    return new User()
  }
}
