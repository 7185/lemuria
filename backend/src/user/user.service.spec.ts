import {JwtModule, JwtService} from '@nestjs/jwt'
import {Test, TestingModule} from '@nestjs/testing'
import {Subscription} from 'rxjs'
import {WebSocket} from 'ws'
import {config} from '../app.config.js'
import {UserService} from './user.service.js'

describe(UserService.name, () => {
  let service: UserService
  let jwtService: JwtService

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [JwtModule.register({secret: config.secret})],
      providers: [UserService]
    }).compile()

    service = module.get<UserService>(UserService)
    jwtService = module.get<JwtService>(JwtService)
  })

  it('should be defined', () => {
    expect(service).toBeDefined()
  })

  it('should clean up timers, close sockets and notify peers on logout', () => {
    const aliceInfo = service.login('alice')
    const bobInfo = service.login('bob')
    const alice = service.getUser(aliceInfo.id ?? '')
    const bob = service.getUser(bobInfo.id ?? '')

    const aliceSocket = {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      close: vi.fn()
    } as unknown as WebSocket
    const bobSocket = {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      close: vi.fn()
    } as unknown as WebSocket

    alice.websocket = aliceSocket
    alice.connected = true
    const posSub = new Subscription()
    const hbSub = new Subscription()
    alice.positionTimer = posSub
    alice.heartbeat = hbSub

    bob.websocket = bobSocket
    bob.connected = true

    service.logout(alice.id)

    expect(posSub.closed).toBe(true)
    expect(hbSub.closed).toBe(true)
    expect(alice.websocket).toBeNull()
    expect(aliceSocket.close).toHaveBeenCalled()
    expect(service.authorizedUsers.has(alice)).toBe(false)
    expect(bobSocket.send).toHaveBeenCalledWith(
      JSON.stringify({type: 'part', data: alice.id}),
      expect.any(Function)
    )
    expect(bobSocket.send).toHaveBeenCalledWith(
      JSON.stringify({type: 'list', data: [bob.toDict()]}),
      expect.any(Function)
    )
  })

  it('should only send to OPEN sockets during broadcast', () => {
    const aliceInfo = service.login('alice')
    const bobInfo = service.login('bob')
    const alice = service.getUser(aliceInfo.id ?? '')
    const bob = service.getUser(bobInfo.id ?? '')
    const openSocket = {
      readyState: WebSocket.OPEN,
      send: vi.fn()
    } as unknown as WebSocket
    const closedSocket = {
      readyState: WebSocket.CLOSED,
      send: vi.fn()
    } as unknown as WebSocket

    alice.websocket = openSocket
    alice.connected = true
    bob.websocket = closedSocket
    bob.connected = true

    service.broadcast({type: 'msg', user: alice.id, data: 'hi'})

    expect(openSocket.send).toHaveBeenCalledWith(
      JSON.stringify({type: 'msg', user: alice.id, data: 'hi'}),
      expect.any(Function)
    )
    expect(closedSocket.send).not.toHaveBeenCalled()
  })

  it('should enforce JWT token type for access and refresh cookies', () => {
    const alice = service.login('alice')
    const accessToken = jwtService.sign({id: alice.id, type: 'access'})
    const refreshToken = jwtService.sign({id: alice.id, type: 'refresh'})
    const untypedToken = jwtService.sign({id: alice.id})

    expect(
      service.getUserFromAccessCookie(
        `${config.cookie.accessName}=${accessToken}`
      ).id
    ).toBe(alice.id)
    expect(
      service.getUserFromAccessCookie(
        `${config.cookie.accessName}=${refreshToken}`
      ).id
    ).toBeNull()
    expect(
      service.getUserFromAccessCookie(
        `${config.cookie.accessName}=${untypedToken}`
      ).id
    ).toBeNull()

    expect(
      service.getUserFromRefreshCookie(
        `${config.cookie.refreshName}=${refreshToken}`
      ).id
    ).toBe(alice.id)
    expect(
      service.getUserFromRefreshCookie(
        `${config.cookie.refreshName}=${accessToken}`
      ).id
    ).toBeNull()
  })

  it('should purge expired disconnected sessions on login', () => {
    const staleInfo = service.login('stale')
    const activeInfo = service.login('active')
    const staleUser = service.getUser(staleInfo.id ?? '')
    const activeUser = service.getUser(activeInfo.id ?? '')

    staleUser.lastSeen = Date.now() - (config.cookie.refreshExpires + 10) * 1000
    activeUser.lastSeen =
      Date.now() - (config.cookie.refreshExpires + 10) * 1000
    activeUser.connected = true

    service.login('newcomer')

    expect(service.authorizedUsers.has(staleUser)).toBe(false)
    expect(service.authorizedUsers.has(activeUser)).toBe(true)
  })
})
