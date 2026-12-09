import type {IncomingMessage} from 'http'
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

export const WS_SESSION_REPLACED = 4000

export interface Message {
  type: string
  user?: string | null
  data: any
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

  constructor(
    private readonly authSvc: AuthService,
    private readonly userSvc: UserService
  ) {}

  handleConnection(client: WebSocket, request: IncomingMessage) {
    const user = this.authSvc.getUserFromAccessCookie(
      request.headers.cookie ?? ''
    )
    client.on('error', (err) => {
      this.logger.warn(
        `WebSocket error${user.id ? ` for user ${user.id}` : ''}: ${err.message}`
      )
    })
    if (!user.id) {
      client.close()
      return
    }
    client.on('message', (payload: RawData) => {
      if (user.websocket !== client) {
        return
      }
      this.handleMessage(user, payload)
    })

    const previousSocket = user.websocket
    const wasConnected = user.connected
    user.websocket = client
    user.connected = true
    if (previousSocket && previousSocket !== client) {
      previousSocket.close(WS_SESSION_REPLACED, 'Session opened in another tab')
    }

    if (!user.positionTimer || user.positionTimer.closed) {
      user.positionTimer = timer(0, config.positionUpdateTick).subscribe(() => {
        this.userSvc.sendPosition(user)
      })
    }

    let isAlive = true
    client.on('pong', () => {
      isAlive = true
    })
    user.heartbeat?.unsubscribe()
    user.heartbeat = timer(0, config.heartbeatRate).subscribe(() => {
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

    this.userSvc.broadcastUserlist()
    if (!wasConnected) {
      this.userSvc.broadcast({type: 'join', data: user.id})
    }
  }

  handleDisconnect(client: WebSocket) {
    for (const user of this.userSvc.authorizedUsers) {
      if (user.websocket === client) {
        user.websocket = null
        user.positionTimer?.unsubscribe()
        user.heartbeat?.unsubscribe()
        user.positionTimer = undefined
        user.heartbeat = undefined
        user.connected = false
        user.lastSeen = Date.now()
        this.userSvc.broadcast({
          type: 'part',
          data: user.id
        })
        this.userSvc.broadcastUserlist()
        break
      }
    }
  }

  onModuleDestroy() {
    for (const user of this.userSvc.authorizedUsers) {
      user.positionTimer?.unsubscribe()
      user.heartbeat?.unsubscribe()
      user.positionTimer = undefined
      user.heartbeat = undefined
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
        this.userSvc.broadcast({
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
        this.userSvc.broadcast({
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
