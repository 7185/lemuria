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
    send: vi.fn(),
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

const sentMessages = (raw: {send: ReturnType<typeof vi.fn>}) =>
  raw.send.mock.calls.map(([payload]) => JSON.parse(payload as string))

const must = <T>(value: T | null | undefined): T => {
  if (value == null) {
    throw new Error('Expected value to be defined')
  }
  return value
}

describe(WsGateway.name, () => {
  let gateway: WsGateway
  let userService: UserService
  let validUser: User
  let validRequest: IncomingMessage

  beforeEach(async () => {
    vi.useFakeTimers()

    const module: TestingModule = await Test.createTestingModule({
      imports: [UserModule, AuthModule],
      providers: [WsGateway]
    })
      .overrideProvider(AuthService)
      .useValue({
        getUserFromToken: vi.fn((token: string | null, type: string) => {
          if (type !== 'access' || !token) {
            return null
          }
          return userService.getUser(token)
        })
      })
      .compile()

    gateway = module.get<WsGateway>(WsGateway)
    userService = module.get<UserService>(UserService)

    const {id} = userService.login('alice')
    validUser = must(userService.getUser(id))
    validRequest = {
      headers: {cookie: `${config.cookie.accessName}=${validUser.id}`}
    } as IncomingMessage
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
      expect(validUser.connected).toBe(false)
      expect(raw.send).not.toHaveBeenCalled()
      expect(() => emit('error', new Error('reset'))).not.toThrow()
    })

    it('should register user websocket, start timers and broadcast join', () => {
      const peerInfo = userService.login('bob')
      const peer = createMockSocket()
      gateway.handleConnection(peer.socket, {
        headers: {cookie: `${config.cookie.accessName}=${peerInfo.id}`}
      } as IncomingMessage)
      peer.raw.send.mockClear()

      const {socket, raw} = createMockSocket()
      gateway.handleConnection(socket, validRequest)

      expect(raw.close).not.toHaveBeenCalled()
      expect(validUser.connected).toBe(true)
      expect(sentMessages(peer.raw)).toContainEqual({
        type: 'join',
        data: validUser.id
      })
      expect(sentMessages(peer.raw)).toContainEqual(
        expect.objectContaining({type: 'list'})
      )

      peer.raw.send.mockClear()
      vi.advanceTimersByTime(0)
      expect(raw.ping).toHaveBeenCalled()
      expect(sentMessages(peer.raw)).toContainEqual(
        expect.objectContaining({type: 'pos', user: validUser.id})
      )
    })

    it('should replace previous socket on reconnect without leaking timers or broadcasting part/join', () => {
      const client1 = createMockSocket()
      const client2 = createMockSocket()

      gateway.handleConnection(client1.socket, validRequest)
      const conn1 = must(gateway['connections'].get(validUser.id))
      const firstPosTimer = conn1.positionTimer
      const firstHeartbeat = conn1.heartbeat

      gateway.handleConnection(client2.socket, validRequest)
      const conn2 = must(gateway['connections'].get(validUser.id))

      expect(client1.raw.close).toHaveBeenCalledWith(
        WS_SESSION_REPLACED,
        'Session opened in another tab'
      )
      expect(conn2.socket).toBe(client2.socket)
      expect(conn2.positionTimer).toBe(firstPosTimer)
      expect(firstHeartbeat.closed).toBe(true)
      expect(conn2.heartbeat.closed).toBe(false)

      const joinCalls = sentMessages(client2.raw).filter(
        (msg) => msg.type === 'join'
      )
      expect(joinCalls).toHaveLength(0)

      // Late disconnect of replaced socket must not affect active session
      client2.raw.send.mockClear()
      gateway.handleDisconnect(client1.socket)
      expect(validUser.connected).toBe(true)
      expect(gateway['connections'].get(validUser.id)?.socket).toBe(
        client2.socket
      )
      expect(firstPosTimer.closed).toBe(false)
      expect(conn2.heartbeat.closed).toBe(false)
      expect(client2.raw.send).not.toHaveBeenCalled()

      // Closing active socket stops both timers and removes connection
      const secondHeartbeat = conn2.heartbeat
      gateway.handleDisconnect(client2.socket)
      expect(validUser.connected).toBe(false)
      expect(gateway['connections'].has(validUser.id)).toBe(false)
      expect(firstPosTimer.closed).toBe(true)
      expect(secondHeartbeat.closed).toBe(true)
    })

    it('should terminate unresponsive sockets that miss a pong', () => {
      const client = createMockSocket()

      gateway.handleConnection(client.socket, validRequest)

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

      gateway.handleConnection(client.socket, validRequest)
      vi.advanceTimersByTime(0)

      expect(client.raw.ping).not.toHaveBeenCalled()
    })
  })

  describe('handleDisconnect and UserService events', () => {
    it('should clear connection, stop timers and broadcast part on disconnect', () => {
      const bobInfo = userService.login('bob')
      const bobClient = createMockSocket()
      gateway.handleConnection(bobClient.socket, {
        headers: {cookie: `${config.cookie.accessName}=${bobInfo.id}`}
      } as IncomingMessage)

      const {socket} = createMockSocket()
      gateway.handleConnection(socket, validRequest)
      const conn = must(gateway['connections'].get(validUser.id))
      expect(validUser.connected).toBe(true)
      bobClient.raw.send.mockClear()

      gateway.handleDisconnect(socket)

      expect(gateway['connections'].has(validUser.id)).toBe(false)
      expect(validUser.connected).toBe(false)
      expect(conn.positionTimer.closed).toBe(true)
      expect(conn.heartbeat.closed).toBe(true)
      expect(sentMessages(bobClient.raw)).toContainEqual({
        type: 'part',
        data: validUser.id
      })
    })

    it('should clean up timers, close socket and notify peers on user logout', () => {
      const bobInfo = userService.login('bob')
      const bobUser = must(userService.getUser(bobInfo.id))
      const aliceClient = createMockSocket()
      const bobClient = createMockSocket()

      gateway.handleConnection(aliceClient.socket, validRequest)
      gateway.handleConnection(bobClient.socket, {
        headers: {cookie: `${config.cookie.accessName}=${bobInfo.id}`}
      } as IncomingMessage)
      const conn = must(gateway['connections'].get(validUser.id))
      bobClient.raw.send.mockClear()

      userService.logout(validUser.id)

      expect(conn.positionTimer.closed).toBe(true)
      expect(conn.heartbeat.closed).toBe(true)
      expect(aliceClient.raw.close).toHaveBeenCalled()
      expect(gateway['connections'].has(validUser.id)).toBe(false)
      expect(sentMessages(bobClient.raw)).toStrictEqual([
        {type: 'part', data: validUser.id},
        {type: 'list', data: [bobUser.toDict()]}
      ])
    })

    it('should broadcast updated userlist on world change and only send to OPEN sockets', () => {
      const bobInfo = userService.login('bob')
      const openClient = createMockSocket(WebSocket.OPEN)
      const closedClient = createMockSocket(WebSocket.CLOSED)

      gateway.handleConnection(openClient.socket, validRequest)
      gateway.handleConnection(closedClient.socket, {
        headers: {cookie: `${config.cookie.accessName}=${bobInfo.id}`}
      } as IncomingMessage)
      openClient.raw.send.mockClear()
      closedClient.raw.send.mockClear()

      userService.setWorld(validUser, 3)

      expect(sentMessages(openClient.raw)).toContainEqual(
        expect.objectContaining({type: 'list'})
      )
      expect(closedClient.raw.send).not.toHaveBeenCalled()
    })
  })

  describe('message handling', () => {
    it('should handle msg, pos and avatar messages', () => {
      const {socket, raw, emit} = createMockSocket()

      gateway.handleConnection(socket, validRequest)
      raw.send.mockClear()

      emit('message', Buffer.from(JSON.stringify({type: 'msg', data: 'Hello'})))
      expect(sentMessages(raw)).toContainEqual({
        type: 'msg',
        user: validUser.id,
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
      expect(sentMessages(raw)).toContainEqual({
        type: 'avatar',
        user: validUser.id,
        data: 2
      })
    })

    it('should ignore malformed JSON and invalid payloads without crashing', () => {
      const {socket, raw, emit} = createMockSocket()

      gateway.handleConnection(socket, validRequest)
      raw.send.mockClear()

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
      expect(raw.send).not.toHaveBeenCalled()
    })

    it('should ignore messages arriving on a replaced socket', () => {
      const client1 = createMockSocket()
      const client2 = createMockSocket()

      gateway.handleConnection(client1.socket, validRequest)
      gateway.handleConnection(client2.socket, validRequest)
      client2.raw.send.mockClear()

      client1.emit('message', JSON.stringify({type: 'msg', data: 'stale'}))
      expect(client2.raw.send).not.toHaveBeenCalled()

      client2.emit('message', JSON.stringify({type: 'msg', data: 'fresh'}))
      expect(sentMessages(client2.raw)).toContainEqual({
        type: 'msg',
        user: validUser.id,
        data: 'fresh'
      })
    })
  })

  describe('onModuleDestroy', () => {
    it('should unsubscribe all active user timers on shutdown', () => {
      const {socket} = createMockSocket()
      gateway.handleConnection(socket, validRequest)
      const conn = must(gateway['connections'].get(validUser.id))

      gateway.onModuleDestroy()

      expect(conn.positionTimer.closed).toBe(true)
      expect(conn.heartbeat.closed).toBe(true)
      expect(gateway['connections'].size).toBe(0)
    })
  })
})
