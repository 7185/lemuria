import {Test, TestingModule} from '@nestjs/testing'
import {config} from '../app.config.js'
import {UserService} from './user.service.js'

describe(UserService.name, () => {
  let service: UserService

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UserService]
    }).compile()

    service = module.get<UserService>(UserService)
  })

  it('should be defined', () => {
    expect(service).toBeDefined()
  })

  it('should emit loggedOut and remove user on logout', () => {
    const aliceInfo = service.login('alice')
    const alice = service.getUser(aliceInfo.id)
    expect(alice).not.toBeNull()

    const onLoggedOut = vi.fn()
    service.loggedOut.subscribe(onLoggedOut)

    service.logout(aliceInfo.id)

    expect(service.getUser(aliceInfo.id)).toBeNull()
    expect(onLoggedOut).toHaveBeenCalledWith(alice)
  })

  it('should update user world, emit worldChanged and count connected users per world', () => {
    const aliceInfo = service.login('alice')
    const bobInfo = service.login('bob')
    const alice = service.getUser(aliceInfo.id)
    const bob = service.getUser(bobInfo.id)
    if (!alice || !bob) {
      throw new Error('Expected logged-in users')
    }

    const onWorldChanged = vi.fn()
    service.worldChanged.subscribe(onWorldChanged)

    alice.connected = true
    bob.connected = false
    service.setWorld(alice, 2)
    service.setWorld(bob, 2)

    expect(alice.world).toBe(2)
    expect(onWorldChanged).toHaveBeenCalledTimes(2)
    expect(service.getWorldUserCounts()).toStrictEqual(new Map([[2, 1]]))
  })

  it('should purge expired disconnected sessions on login', () => {
    const staleInfo = service.login('stale')
    const activeInfo = service.login('active')
    const staleUser = service.getUser(staleInfo.id)
    const activeUser = service.getUser(activeInfo.id)
    if (!staleUser || !activeUser) {
      throw new Error('Expected logged-in users')
    }

    staleUser.lastSeen = Date.now() - (config.cookie.refreshExpires + 10) * 1000
    activeUser.lastSeen =
      Date.now() - (config.cookie.refreshExpires + 10) * 1000
    activeUser.connected = true

    service.login('newcomer')

    expect(service.getUser(staleUser.id)).toBeNull()
    expect(service.getUser(activeUser.id)).toBe(activeUser)
  })
})
