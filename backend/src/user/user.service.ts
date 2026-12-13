import {Injectable, Logger} from '@nestjs/common'
import {randomUUID} from 'crypto'
import {WebSocket} from 'ws'
import {config} from '../app.config.js'
import {Message} from '../ws/ws.gateway.js'
import {User} from './user.js'

@Injectable()
export class UserService {
  authorizedUsers = new Map<string, User>()
  private readonly logger = new Logger(UserService.name)

  login(username: string) {
    this.purgeExpiredSessions()
    const userId = randomUUID().substring(0, 8)
    const user = new User({
      id: userId,
      name: username || `Anonymous${userId}`
    })
    this.authorizedUsers.set(userId, user)
    return {id: user.id, name: user.name}
  }

  logout(userId: string | null) {
    if (!userId) {
      return {}
    }
    const user = this.authorizedUsers.get(userId)
    if (!user) {
      return {}
    }
    user.clearTimers()
    const wasConnected = user.connected
    const socket = user.websocket
    user.connected = false
    user.websocket = null
    socket?.close()
    this.authorizedUsers.delete(userId)
    if (wasConnected) {
      this.broadcast({type: 'part', data: user.id})
      this.broadcastUserlist()
    }
    return {}
  }

  getUser(userId: string) {
    return this.authorizedUsers.get(userId) ?? new User()
  }

  broadcast(message: Message) {
    const payload = JSON.stringify(message)
    for (const user of this.authorizedUsers.values()) {
      if (!user.connected || !user.websocket) {
        continue
      }
      this.sendSafe(user.websocket, payload)
    }
  }

  broadcastUserlist() {
    this.broadcast({
      type: 'list',
      data: Array.from(this.authorizedUsers.values())
        .filter((user) => user.connected)
        .map((user) => user.toDict())
    })
  }

  broadcastWorld(world: number, message: Message) {
    const payload = JSON.stringify(message)
    for (const user of this.authorizedUsers.values()) {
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
    for (const [id, user] of this.authorizedUsers) {
      if (!user.connected && user.lastSeen < cutoff) {
        this.authorizedUsers.delete(id)
      }
    }
  }
}
