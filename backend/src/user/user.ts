import type {Subscription} from 'rxjs'
import type {WebSocket} from 'ws'

export class User {
  id: string | null
  name: string
  avatar: number
  websocket: WebSocket | null
  connected: boolean
  position: [number, number, number]
  orientation: [number, number, number]
  world: number
  state: string
  gesture: string | null
  positionTimer?: Subscription
  heartbeat?: Subscription
  lastSeen: number

  constructor(params: User | object = {}) {
    this.id = null
    this.name = 'Anonymous'
    this.position = [0, 0, 0]
    this.orientation = [0, 0, 0]
    this.avatar = 0
    this.state = 'idle'
    this.gesture = null
    this.world = 0
    this.websocket = null
    this.connected = false
    this.lastSeen = Date.now()
    Object.assign(this, params)
  }

  clearTimers() {
    this.positionTimer?.unsubscribe()
    this.heartbeat?.unsubscribe()
    this.positionTimer = undefined
    this.heartbeat = undefined
  }

  toDict() {
    return {
      id: this.id,
      name: this.name,
      avatar: this.avatar,
      world: this.world,
      state: this.state,
      gesture: this.gesture,
      x: this.position[0],
      y: this.position[1],
      z: this.position[2],
      roll: this.orientation[0],
      yaw: this.orientation[1],
      pitch: this.orientation[2]
    }
  }
}
