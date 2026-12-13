export class User {
  id: string
  name: string
  avatar: number
  connected: boolean
  position: [number, number, number]
  orientation: [number, number, number]
  world: number
  state: string
  gesture: string | null
  lastSeen: number

  constructor(params: Partial<User> & {id: string}) {
    this.id = params.id
    this.name = 'Anonymous'
    this.position = [0, 0, 0]
    this.orientation = [0, 0, 0]
    this.avatar = 0
    this.state = 'idle'
    this.gesture = null
    this.world = 0
    this.connected = false
    this.lastSeen = Date.now()
    Object.assign(this, params)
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
