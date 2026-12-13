import type {IncomingMessage} from 'http'
import {Test, TestingModule} from '@nestjs/testing'
import {WebSocket} from 'ws'
import {config} from '../app.config.js'
import {AuthModule} from '../auth/auth.module.js'
import {AuthService} from '../auth/auth.service.js'
import {User} from '../user/user.js'
import {UserModule} from '../user/user.module.js'
import {UserService} from '../user/user.service.js'
import {WS_SESSION_REPLACED, WsGateway} from './ws.gateway.js'

const createMockSocket = (readyState: number = WebSocket.OPEN) => {
  const listeners = new Map<string, (...args: any[]) => void>()
  const socket = {
    readyState,
    close: vi.fn(),
    terminate: vi.fn(),
    ping: vi.fn(),
    on: vi.fn((event: string, cb: (...args: any[]) => void) => {
      listeners.set(event, cb)
    })
  }
  return {
    socket: socket as unknown as WebSocket,
    raw: socket,
    emit: (event: string, ...args: any[]) => listeners.get(event)?.(...args)
  }
}

describe(WsGateway.name, () => {
  let gateway: WsGateway
  let validUser: User
  let mockAuthService: {
    getUserFromToken: ReturnType<typeof vi.fn>
  }
  let mockUserService: {
    authorizedUsers: Map<string, User>
    broadcast: ReturnType<typeof vi.fn>
    broadcastUserlist: ReturnType<typeof vi.fn>
    sendPosition: ReturnType<typeof vi.fn>
  }

  beforeEach(async () => {
    vi.useFakeTimers()

    validUser = new User({id: 'dummy', name: 'alice'})

    mockAuthService = {
      getUserFromToken: vi.fn((token: string | null, type: string) =>
        token === 'valid_token' && type === 'access' ? validUser : new User({})
      )
    }
    mockUserService = {
      authorizedUsers: new Map([['dummy', validUser]]),
      broadcast: vi.fn(),
      broadcastUserlist: vi.fn(),
      sendPosition: vi.fn()
    }
    const module: TestingModule = await Test.createTestingModule({
      imports: [UserModule, AuthModule],
      providers: [WsGateway]
    })
      .overrideProvider(AuthService)
      .useValue(mockAuthService)
      .overrideProvider(UserService)
      .useValue(mockUserService)
      .compile()

    gateway = module.get<WsGateway>(WsGateway)
  })

  afterEach(() => {
    gateway.onModuleDestroy()
    vi.useRealTimers()
  })

  it('should be defined', () => {
    expect(gateway).toBeDefined()
  })

  describe('handleConnection', () => {
    it('should close connection if user is not authenticated', () => {
      const {socket, raw, emit} = createMockSocket()
      const requestMock = {headers: {cookie: 'invalid'}} as IncomingMessage

      gateway.handleConnection(socket, requestMock)

      expect(raw.close).toHaveBeenCalled()
      expect(validUser.connected).toBeFalsy()
      expect(mockUserService.broadcast).not.toHaveBeenCalled()
      expect(() => emit('error', new Error('reset'))).not.toThrow()
    })

    it('should register user websocket, start timers and broadcast join', () => {
      const {socket, raw} = createMockSocket()
      const requestMock = {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage

      gateway.handleConnection(socket, requestMock)

      expect(raw.close).not.toHaveBeenCalled()
      expect(validUser.connected).toBe(true)
      expect(validUser.websocket).toBe(socket)

      expect(mockUserService.broadcastUserlist).toHaveBeenCalled()
      expect(mockUserService.broadcast).toHaveBeenCalledWith({
        type: 'join',
        data: 'dummy'
      })

      vi.advanceTimersByTime(0)
      expect(mockUserService.sendPosition).toHaveBeenCalledWith(validUser)
      expect(raw.ping).toHaveBeenCalled()
    })

    it('should replace previous socket on reconnect without leaking timers or broadcasting part/join', () => {
      const client1 = createMockSocket()
      const client2 = createMockSocket()
      const requestMock = {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage

      gateway.handleConnection(client1.socket, requestMock)
      const firstPosTimer = validUser.positionTimer
      const firstHeartbeat = validUser.heartbeat

      gateway.handleConnection(client2.socket, requestMock)

      expect(client1.raw.close).toHaveBeenCalledWith(
        WS_SESSION_REPLACED,
        'Session opened in another tab'
      )
      expect(validUser.websocket).toBe(client2.socket)
      expect(validUser.positionTimer).toBe(firstPosTimer)
      expect(firstHeartbeat?.closed).toBe(true)
      expect(validUser.heartbeat?.closed).toBe(false)

      const joinCalls = mockUserService.broadcast.mock.calls.filter(
        ([msg]) => msg.type === 'join'
      )
      expect(joinCalls).toHaveLength(1)

      // Late disconnect of replaced socket must not affect active session
      mockUserService.broadcast.mockClear()
      gateway.handleDisconnect(client1.socket)
      expect(validUser.connected).toBe(true)
      expect(validUser.websocket).toBe(client2.socket)
      expect(firstPosTimer?.closed).toBe(false)
      expect(validUser.heartbeat?.closed).toBe(false)
      expect(mockUserService.broadcast).not.toHaveBeenCalled()

      // Closing active socket stops both timers and broadcasts part
      const secondHeartbeat = validUser.heartbeat
      gateway.handleDisconnect(client2.socket)
      expect(validUser.connected).toBe(false)
      expect(validUser.websocket).toBeNull()
      expect(firstPosTimer?.closed).toBe(true)
      expect(secondHeartbeat?.closed).toBe(true)
      expect(validUser.positionTimer).toBeUndefined()
      expect(validUser.heartbeat).toBeUndefined()
      expect(mockUserService.broadcast).toHaveBeenCalledWith({
        type: 'part',
        data: 'dummy'
      })
    })

    it('should terminate unresponsive sockets that miss a pong', () => {
      const client = createMockSocket()
      const requestMock = {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage

      gateway.handleConnection(client.socket, requestMock)

      // Initial ping at t=0
      vi.advanceTimersByTime(0)
      expect(client.raw.ping).toHaveBeenCalledTimes(1)
      expect(client.raw.terminate).not.toHaveBeenCalled()

      // Client responds with pong -> stays alive on next tick
      client.emit('pong')
      vi.advanceTimersByTime(config.heartbeatRate)
      expect(client.raw.ping).toHaveBeenCalledTimes(2)
      expect(client.raw.terminate).not.toHaveBeenCalled()

      // Client does NOT respond with pong -> terminated on next tick
      vi.advanceTimersByTime(config.heartbeatRate)
      expect(client.raw.terminate).toHaveBeenCalledTimes(1)
    })

    it('should skip pinging sockets that are not OPEN', () => {
      const client = createMockSocket(WebSocket.CLOSING)
      const requestMock = {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage

      gateway.handleConnection(client.socket, requestMock)
      vi.advanceTimersByTime(0)

      expect(client.raw.ping).not.toHaveBeenCalled()
    })
  })

  describe('handleDisconnect', () => {
    it('should clear websocket, stop timers and broadcast part on disconnect', () => {
      const {socket} = createMockSocket()
      const requestMock = {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage

      gateway.handleConnection(socket, requestMock)
      const posTimer = validUser.positionTimer
      const heartbeat = validUser.heartbeat
      expect(validUser.connected).toBe(true)

      gateway.handleDisconnect(socket)

      expect(validUser.websocket).toBeNull()
      expect(validUser.connected).toBe(false)
      expect(posTimer?.closed).toBe(true)
      expect(heartbeat?.closed).toBe(true)
      expect(validUser.positionTimer).toBeUndefined()
      expect(validUser.heartbeat).toBeUndefined()
      expect(mockUserService.broadcast).toHaveBeenCalledWith({
        type: 'part',
        data: 'dummy'
      })
    })
  })

  describe('message handling', () => {
    it('should handle msg, pos and avatar messages', () => {
      const {socket, emit} = createMockSocket()

      gateway.handleConnection(socket, {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage)

      emit('message', Buffer.from(JSON.stringify({type: 'msg', data: 'Hello'})))
      expect(mockUserService.broadcast).toHaveBeenCalledWith({
        type: 'msg',
        user: 'dummy',
        data: 'Hello'
      })

      emit(
        'message',
        JSON.stringify({
          type: 'pos',
          data: {
            pos: {x: 1, y: 2, z: 3},
            ori: {x: 4, y: 5, z: 6},
            state: 'walk',
            gesture: 'wave'
          }
        })
      )
      expect(validUser.position).toEqual([1, 2, 3])
      expect(validUser.orientation).toEqual([4, 5, 6])
      expect(validUser.state).toBe('walk')
      expect(validUser.gesture).toBe('wave')

      emit('message', JSON.stringify({type: 'avatar', data: 2}))
      expect(validUser.avatar).toBe(2)
      expect(mockUserService.broadcast).toHaveBeenCalledWith({
        type: 'avatar',
        user: 'dummy',
        data: 2
      })
    })

    it('should ignore malformed JSON and invalid payloads without crashing', () => {
      const {socket, emit} = createMockSocket()

      gateway.handleConnection(socket, {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage)
      mockUserService.broadcast.mockClear()

      expect(() => emit('message', '{invalid json')).not.toThrow()
      expect(() => emit('message', 'null')).not.toThrow()
      expect(() => emit('message', '42')).not.toThrow()
      expect(() => emit('message', '[]')).not.toThrow()
      expect(() =>
        emit('message', JSON.stringify({type: 'pos', data: null}))
      ).not.toThrow()
      expect(() =>
        emit(
          'message',
          JSON.stringify({
            type: 'pos',
            data: {pos: {x: 'bad', y: 0, z: 0}, ori: {x: 0, y: 0, z: 0}}
          })
        )
      ).not.toThrow()
      expect(() =>
        emit('message', JSON.stringify({type: 'unknown', data: {}}))
      ).not.toThrow()
      expect(() =>
        emit('message', JSON.stringify({type: 'msg', data: 123}))
      ).not.toThrow()
      expect(() =>
        emit('message', JSON.stringify({type: 'msg', data: 'a'.repeat(2001)}))
      ).not.toThrow()
      expect(() =>
        emit('message', JSON.stringify({type: 'avatar', data: 'not-a-number'}))
      ).not.toThrow()
      expect(() =>
        emit('message', JSON.stringify({type: 'avatar', data: -1}))
      ).not.toThrow()
      expect(() => emit('error', new Error('ECONNRESET'))).not.toThrow()

      expect(validUser.position).toEqual([0, 0, 0])
      expect(validUser.avatar).toBe(0)
      expect(mockUserService.broadcast).not.toHaveBeenCalled()
    })

    it('should ignore messages arriving on a replaced socket', () => {
      const client1 = createMockSocket()
      const client2 = createMockSocket()
      const requestMock = {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage

      gateway.handleConnection(client1.socket, requestMock)
      gateway.handleConnection(client2.socket, requestMock)
      mockUserService.broadcast.mockClear()

      client1.emit('message', JSON.stringify({type: 'msg', data: 'stale'}))
      expect(mockUserService.broadcast).not.toHaveBeenCalled()

      client2.emit('message', JSON.stringify({type: 'msg', data: 'fresh'}))
      expect(mockUserService.broadcast).toHaveBeenCalledWith({
        type: 'msg',
        user: 'dummy',
        data: 'fresh'
      })
    })
  })

  describe('onModuleDestroy', () => {
    it('should unsubscribe all active user timers on shutdown', () => {
      const {socket} = createMockSocket()
      gateway.handleConnection(socket, {
        headers: {cookie: `${config.cookie.accessName}=valid_token`}
      } as IncomingMessage)

      const posTimer = validUser.positionTimer
      const heartbeat = validUser.heartbeat

      gateway.onModuleDestroy()

      expect(posTimer?.closed).toBe(true)
      expect(heartbeat?.closed).toBe(true)
      expect(validUser.positionTimer).toBeUndefined()
      expect(validUser.heartbeat).toBeUndefined()
    })
  })
})
