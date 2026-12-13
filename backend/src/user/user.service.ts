import {Injectable} from '@nestjs/common'
import {randomUUID} from 'crypto'
import {Subject} from 'rxjs'
import {config} from '../app.config.js'
import {User} from './user.js'

@Injectable()
export class UserService {
  readonly loggedOut = new Subject<User>()
  readonly worldChanged = new Subject<User>()
  private readonly authorizedUsers = new Map<string, User>()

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

  logout(userId: string) {
    const user = this.authorizedUsers.get(userId)
    if (!user) {
      return {}
    }
    this.authorizedUsers.delete(userId)
    this.loggedOut.next(user)
    return {}
  }

  getUser(userId: string): User | null {
    return this.authorizedUsers.get(userId) ?? null
  }

  setWorld(user: User, worldId: number) {
    user.world = worldId
    this.worldChanged.next(user)
  }

  getWorldUserCounts(): Map<number, number> {
    const counts = new Map<number, number>()
    for (const user of this.authorizedUsers.values()) {
      if (user.connected) {
        counts.set(user.world, (counts.get(user.world) ?? 0) + 1)
      }
    }
    return counts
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
