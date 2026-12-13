import type {IncomingMessage} from 'http'
import type {Subscription} from 'rxjs'
import type {RawData} from 'ws'
import {Logger, OnModuleDestroy} from '@nestjs/common'
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway
} from '@nestjs/websockets'
import {noop, timer} from 'rxjs'
import {WebSocket} from 'ws'
import {config} from '../app.config.js'
import {AuthService} from '../auth/auth.service.js'
import {User} from '../user/user.js'
import {UserService} from '../user/user.service.js'
import {extractCookie} from '../utils/utils.js'

export const WS_SESSION_REPLACED = 4000

export interface Message {
  type: string
  user?: string | null
  data: any
}

interface ClientConnection {
  user: User
  socket: WebSocket
  positionTimer: Subscription
  heartbeat: Subscription
}

const rawDataToString = (payload: RawData | string): string => {
  if (typeof payload === 'string') {
    return payload
  }
  if (Buffer.isBuffer(payload)) {
    return payload.toString('utf8')
  }
  if (Array.isArray(payload)) {
    return Buffer.concat(payload).toString('utf8')
  }
  return Buffer.from(payload).toString('utf8')
}

@WebSocketGateway({path: '/api/v1/ws', maxPayload: 64 * 1024})
export class WsGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(WsGateway.name)
  private readonly connections = new Map<string, ClientConnection>()
  private readonly loggedOutSub: Subscription
  private readonly worldChangedSub: Subscription

  constructor(
    private readonly authSvc: AuthService,
    private readonly userSvc: UserService
  ) {
    this.loggedOutSub = this.userSvc.loggedOut.subscribe((user) => {
      this.disconnectUser(user)
    })
    this.worldChangedSub = this.userSvc.worldChanged.subscribe(() => {
      this.broadcastUserlist()
    })
  }

  handleConnection(client: WebSocket, request: IncomingMessage) {
    const token = extractCookie(
      request.headers.cookie,
      config.cookie.accessName
    )
    const user = this.authSvc.getUserFromToken(token, 'access')
    client.on('error', (err) => {
      this.logger.warn(
        `WebSocket error${user ? ` for user ${user.id}` : ''}: ${err.message}`
      )
    })
    if (!user) {
      client.close()
      return
    }
    client.on('message', (payload: RawData) => {
      if (this.connections.get(user.id)?.socket !== client) {
        return
      }
      this.handleMessage(user, payload)
    })

    const existing = this.connections.get(user.id)
    const wasConnected = user.connected
    const positionTimer =
      existing && !existing.positionTimer.closed
        ? existing.positionTimer
        : timer(0, config.positionUpdateTick).subscribe(() => {
            this.sendPosition(user)
          })

    let isAlive = true
    client.on('pong', () => {
      isAlive = true
    })
    existing?.heartbeat.unsubscribe()
    const heartbeat = timer(0, config.heartbeatRate).subscribe(() => {
      if (client.readyState !== WebSocket.OPEN) {
        return
      }
      if (!isAlive) {
        client.terminate()
        return
      }
      isAlive = false
      client.ping(noop)
    })

    this.connections.set(user.id, {
      user,
      socket: client,
      positionTimer,
      heartbeat
    })
    user.connected = true
    if (existing && existing.socket !== client) {
      existing.socket.close(
        WS_SESSION_REPLACED,
        'Session opened in another tab'
      )
    }

    this.broadcastUserlist()
    if (!wasConnected) {
      this.broadcast({type: 'join', data: user.id})
    }
  }

  handleDisconnect(client: WebSocket) {
    for (const conn of this.connections.values()) {
      if (conn.socket !== client) {
        continue
      }
      conn.user.lastSeen = Date.now()
      this.disconnectUser(conn.user, false)
      break
    }
  }

  onModuleDestroy() {
    this.loggedOutSub.unsubscribe()
    this.worldChangedSub.unsubscribe()
    for (const conn of this.connections.values()) {
      conn.positionTimer.unsubscribe()
      conn.heartbeat.unsubscribe()
    }
    this.connections.clear()
  }

  broadcast(message: Message) {
    const payload = JSON.stringify(message)
    for (const conn of this.connections.values()) {
      this.sendSafe(conn.socket, payload)
    }
  }

  broadcastUserlist() {
    this.broadcast({
      type: 'list',
      data: Array.from(this.connections.values(), (conn) => conn.user.toDict())
    })
  }

  broadcastWorld(world: number, message: Message) {
    const payload = JSON.stringify(message)
    for (const conn of this.connections.values()) {
      if (conn.user.world !== world) {
        continue
      }
      if (message.type === 'pos' && message.user === conn.user.id) {
        continue
      }
      this.sendSafe(conn.socket, payload)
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

  private disconnectUser(user: User, closeSocket = true) {
    const conn = this.connections.get(user.id)
    if (!conn) {
      return
    }
    this.connections.delete(user.id)
    conn.positionTimer.unsubscribe()
    conn.heartbeat.unsubscribe()
    user.connected = false
    if (closeSocket) {
      conn.socket.close()
    }
    this.broadcast({type: 'part', data: user.id})
    this.broadcastUserlist()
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

  private handleMessage(user: User, payload: RawData | string) {
    let message: Message
    try {
      const parsed: unknown = JSON.parse(rawDataToString(payload))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return
      }
      message = parsed as Message
    } catch {
      this.logger.warn(`Invalid WebSocket JSON payload from user ${user.id}`)
      return
    }

    switch (message.type) {
      case 'msg':
        if (
          typeof message.data !== 'string' ||
          message.data.length === 0 ||
          message.data.length > 2000
        ) {
          this.logger.warn(`Invalid msg payload from user ${user.id}`)
          return
        }
        this.broadcast({
          type: 'msg',
          user: user.id,
          data: message.data
        })
        break
      case 'pos': {
        const pos = message.data?.pos
        const ori = message.data?.ori
        if (
          !Number.isFinite(pos?.x) ||
          !Number.isFinite(pos?.y) ||
          !Number.isFinite(pos?.z) ||
          !Number.isFinite(ori?.x) ||
          !Number.isFinite(ori?.y) ||
          !Number.isFinite(ori?.z)
        ) {
          this.logger.warn(`Invalid pos payload from user ${user.id}`)
          return
        }
        user.position = [pos.x, pos.y, pos.z]
        user.orientation = [ori.x, ori.y, ori.z]
        if (
          typeof message.data.state === 'string' &&
          message.data.state.length <= 64
        ) {
          user.state = message.data.state
        }
        if (
          message.data.gesture === null ||
          (typeof message.data.gesture === 'string' &&
            message.data.gesture.length <= 64)
        ) {
          user.gesture = message.data.gesture
        }
        break
      }
      case 'avatar':
        if (
          typeof message.data !== 'number' ||
          !Number.isInteger(message.data) ||
          message.data < 0 ||
          message.data > 1000
        ) {
          this.logger.warn(`Invalid avatar payload from user ${user.id}`)
          return
        }
        user.avatar = message.data
        this.broadcast({
          type: 'avatar',
          user: user.id,
          data: user.avatar
        })
        break
      default:
        this.logger.warn(`Unknown message type: ${String(message.type)}`)
        break
    }
  }
}
