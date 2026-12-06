import {Injectable, Logger} from '@nestjs/common'
import {JwtService} from '@nestjs/jwt'
import {randomUUID} from 'crypto'
import {WebSocket} from 'ws'
import {config} from '../app.config.js'
import {Message} from '../ws/ws.gateway.js'
import {User} from './user.js'

@Injectable()
export class UserService {
  authorizedUsers = new Set<User>()
  private readonly logger = new Logger(UserService.name)
  private cookieAccessRegex = new RegExp(`${config.cookie.accessName}=([^;]+)`)
  private cookieRefreshRegex = new RegExp(
    `${config.cookie.refreshName}=([^;]+)`
  )

  constructor(private readonly jwtService: JwtService) {}

  login(username: string) {
    this.purgeExpiredSessions()
    const userId = randomUUID().substring(0, 8)
    const user = new User({
      id: userId,
      name: username || `Anonymous${userId}`
    })
    this.authorizedUsers.add(user)
    return {id: user.id, name: user.name}
  }

  logout(userId: string | null) {
    for (const u of this.authorizedUsers) {
      if (u.id === userId) {
        u.positionTimer?.unsubscribe()
        u.heartbeat?.unsubscribe()
        u.positionTimer = undefined
        u.heartbeat = undefined
        const wasConnected = u.connected
        const socket = u.websocket
        u.connected = false
        u.websocket = null
        socket?.close()
        this.authorizedUsers.delete(u)
        if (wasConnected) {
          this.broadcast({type: 'part', data: u.id})
          this.broadcastUserlist()
        }
        break
      }
    }
    return {}
  }

  getUser(userId: string) {
    for (const user of this.authorizedUsers) {
      if (user.id === userId) {
        return user
      }
    }
    return new User()
  }

  getUserFromAccessCookie(cookie: string) {
    return this.getUserFromCookie(cookie, this.cookieAccessRegex, 'access')
  }

  getUserFromRefreshCookie(cookie: string) {
    return this.getUserFromCookie(cookie, this.cookieRefreshRegex, 'refresh')
  }

  broadcast(message: Message) {
    const payload = JSON.stringify(message)
    for (const user of this.authorizedUsers) {
      if (!user.connected || !user.websocket) {
        continue
      }
      this.sendSafe(user.websocket, payload)
    }
  }

  broadcastUserlist() {
    this.broadcast({
      type: 'list',
      data: Array.from(this.authorizedUsers)
        .filter((user: User) => user.connected)
        .map((user: User) => user.toDict())
    })
  }

  broadcastWorld(world: number, message: Message) {
    const payload = JSON.stringify(message)
    for (const user of this.authorizedUsers) {
      if (!user.connected || !user.websocket || user.world !== world) {
        continue
      }
      if (message.type === 'pos' && message.user === user.id) {
        continue
      }
      this.sendSafe(user.websocket, payload)
    }
  }

  sendPosition(user: User) {
    this.broadcastWorld(user.world, {
      type: 'pos',
      user: user.id,
      data: {
        pos: {
          x: user.position[0],
          y: user.position[1],
          z: user.position[2]
        },
        ori: {
          x: user.orientation[0],
          y: user.orientation[1],
          z: user.orientation[2]
        },
        state: user.state,
        gesture: user.gesture
      }
    })
  }

  private sendSafe(socket: WebSocket, payload: string) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payload, (err) => {
        if (err) {
          this.logger.warn(`Failed to send WebSocket message: ${err.message}`)
        }
      })
    }
  }

  private purgeExpiredSessions() {
    const cutoff = Date.now() - config.cookie.refreshExpires * 1000
    for (const user of this.authorizedUsers) {
      if (!user.connected && user.lastSeen < cutoff) {
        this.authorizedUsers.delete(user)
      }
    }
  }

  private getUserFromCookie(
    cookie: string,
    regex: RegExp,
    expectedType: 'access' | 'refresh'
  ) {
    const authCookie = regex?.exec(cookie)
    if (authCookie) {
      try {
        const payload = this.jwtService.verify(authCookie[1])
        if (payload['type'] !== expectedType) {
          return new User()
        }
        const user = this.getUser(payload['id'])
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
