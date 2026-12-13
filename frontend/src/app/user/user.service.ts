import type {Vector3Like} from 'three'
import {inject, Service, signal} from '@angular/core'
import {Subject} from 'rxjs'
import {AuthService} from '../auth/auth.service'
import {User} from './user.model'

@Service()
export class UserService {
  userList = signal<User[]>([])
  avatarChanged = new Subject<User>()

  private readonly authSvc = inject(AuthService)
  private userMap = new Map<string, User>()

  getUser(id: string) {
    return this.userMap.get(id) ?? new User()
  }

  clearList() {
    this.userMap.clear()
    this.userList.set([])
  }

  refreshList(list: User[]) {
    const nextMap = new Map<string, User>()
    const newList: User[] = []
    for (const u of list) {
      const existing = this.userMap.get(u.id)
      if (existing != null) {
        existing.world = u.world
        nextMap.set(u.id, existing)
        newList.push(existing)
        continue
      }
      const created = new User({
        id: u.id,
        name: u.name,
        avatar: u.avatar,
        world: u.world,
        x: u.x ?? 0,
        y: u.y ?? 0,
        z: u.z ?? 0,
        roll: u.roll ?? 0,
        yaw: u.yaw ?? 0,
        pitch: u.pitch ?? 0,
        oldX: u.x ?? 0,
        oldY: u.y ?? 0,
        oldZ: u.z ?? 0,
        oldRoll: u.roll ?? 0,
        oldYaw: u.yaw ?? 0,
        oldPitch: u.pitch ?? 0,
        state: u.state ?? 'idle',
        gesture: u.gesture ?? null
      })
      nextMap.set(u.id, created)
      newList.push(created)
    }
    this.userMap = nextMap
    this.userList.set(newList)
  }

  setAvatar(userId: string, avatarId: number) {
    const user = this.getUser(userId)
    if (!user.id || user.id === this.authSvc.getLogged()().id) {
      return
    }
    user.avatar = avatarId
    this.avatarChanged.next(user)
  }

  setPosition(
    userId: string,
    position: [Vector3Like, Vector3Like],
    state = 'idle',
    gesture: string | null = null
  ) {
    const u = this.getUser(userId)
    if (!u.id) {
      return
    }
    u.state = state
    u.gesture = gesture
    if (
      u.x === position[0].x &&
      u.y === position[0].y &&
      u.z === position[0].z &&
      u.roll === position[1].x &&
      u.yaw === position[1].y &&
      u.pitch === position[1].z
    ) {
      return
    }
    u.oldX = u.x
    u.oldY = u.y
    u.oldZ = u.z
    u.oldRoll = u.roll
    u.oldYaw = u.yaw
    u.oldPitch = u.pitch
    u.x = position[0].x
    u.y = position[0].y
    u.z = position[0].z
    u.roll = position[1].x
    u.yaw = position[1].y
    u.pitch = position[1].z
    u.completion = 0
  }
}
