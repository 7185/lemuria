import {Injectable} from '@nestjs/common'
import {JwtService} from '@nestjs/jwt'
import {config} from '../app.config.js'
import {User} from '../user/user.js'
import {UserService} from '../user/user.service.js'

@Injectable()
export class AuthService {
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

  getUserFromToken(token: string | null, expectedType: 'access' | 'refresh') {
    if (!token) {
      return new User()
    }
    try {
      const payload = this.jwtService.verify(token)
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
}
