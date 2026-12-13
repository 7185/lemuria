import {Injectable} from '@nestjs/common'
import {JwtService} from '@nestjs/jwt'
import type {User} from '../user/user.js'
import {config} from '../app.config.js'
import {UserService} from '../user/user.service.js'

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly userService: UserService
  ) {}

  signAccessToken(userId: string) {
    return this.jwtService.sign(
      {id: userId, type: 'access'},
      {expiresIn: config.cookie.accessExpires}
    )
  }

  signRefreshToken(userId: string) {
    return this.jwtService.sign(
      {id: userId, type: 'refresh'},
      {expiresIn: config.cookie.refreshExpires}
    )
  }

  getUserFromToken(
    token: string | null,
    expectedType: 'access' | 'refresh'
  ): User | null {
    if (!token) {
      return null
    }
    try {
      const payload = this.jwtService.verify(token)
      if (payload['type'] !== expectedType) {
        return null
      }
      const user = this.userService.getUser(payload['id'])
      if (user) {
        user.lastSeen = Date.now()
      }
      return user
    } catch (_) {
      return null
    }
  }
}
