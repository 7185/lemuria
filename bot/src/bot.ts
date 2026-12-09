import type {AxiosResponse} from 'axios'
import axios from 'axios'
import WebSocket from 'ws'

const AUTH_COOKIE = 'lemuria_token_access'
const DEBUG = false

interface UserData {
  id: string
  name: string
  avatar: number
  world: number
  state?: string
  gesture?: string | null
  x?: number
  y?: number
  z?: number
  roll?: number
  yaw?: number
  pitch?: number
}

interface WorldData {
  id: number
  name: string
  users: number
}

interface PositionData {
  pos: {x: number; y: number; z: number}
  ori: {x: number; y: number; z: number}
  state: string
  gesture: string | null
}

type BotMessage =
  | {type: 'avatar'; user: string; data: number}
  | {type: 'join' | 'part'; data: string}
  | {type: 'list'; data: UserData[]}
  | {type: 'msg'; user: string; data: string}
  | {type: 'pos'; user: string; data: PositionData}

class User {
  name: string
  world: number
  x: number
  y: number
  z: number
  roll: number
  yaw: number
  pitch: number
  avatar: number
  state: string
  gesture: string | null

  constructor(name = '') {
    this.name = name
    this.world = 0
    this.x = 0
    this.y = 0
    this.z = 0
    this.roll = 0
    this.yaw = 0
    this.pitch = 0
    this.avatar = 0
    this.state = 'idle'
    this.gesture = null
  }

  setPosition(x = 0, y = 0, z = 0, roll = 0, yaw = 0, pitch = 0): void {
    this.x = x
    this.y = y
    this.z = z
    this.roll = roll
    this.yaw = yaw
    this.pitch = pitch
  }
}

class Bot extends User {
  webUrl: string
  wsUrl: string
  ws: WebSocket | null
  loggingEnabled: boolean
  connected: boolean
  handlers: Record<string, () => void>
  userlist: Record<string, User>
  worldlist: Record<number, {name: string; users: number}>
  cookiejar: Record<string, string>

  constructor(webUrl: string, wsUrl: string, loggingEnabled = true) {
    super()
    this.webUrl = webUrl
    this.wsUrl = wsUrl
    this.ws = null
    this.loggingEnabled = loggingEnabled
    this.connected = false
    this.handlers = {}
    this.userlist = {}
    this.worldlist = {}
    this.cookiejar = {}
  }

  log(txt: string): void {
    if (!this.loggingEnabled) {
      return
    }
    console.log(txt)
  }

  async _callback(name: string, ...parameters: unknown[]): Promise<void> {
    const instances = [this, ...Object.values(this.handlers)]
    for (const inst of instances) {
      const f = (inst as unknown as Record<string, unknown>)[name]
      if (typeof f !== 'function') continue
      if (DEBUG) {
        this.log(`calling ${name}() on instance ${inst.name}`)
      }
      if (f) {
        await f.apply(inst, parameters)
      }
    }
  }

  async _processMsg(msg: BotMessage): Promise<void> {
    this.log(`> ${JSON.stringify(msg)}`)

    if (!msg.type) {
      this.log('* unknown message')
      return
    }

    switch (msg.type) {
      case 'avatar': {
        const user = this.userlist[msg.user]
        if (user) {
          user.avatar = msg.data
        }
        await this._callback('on_user_avatar', msg.user, msg.data)
        break
      }
      case 'join':
        await this._callback('on_user_join', msg.data)
        break
      case 'list': {
        this.userlist = {}
        for (const u of msg.data) {
          const user = new User(u.name)
          user.avatar = u.avatar
          user.world = u.world
          user.setPosition(
            u.x ?? 0,
            u.y ?? 0,
            u.z ?? 0,
            u.roll ?? 0,
            u.yaw ?? 0,
            u.pitch ?? 0
          )
          user.state = u.state ?? 'idle'
          user.gesture = u.gesture ?? null
          this.userlist[u.id] = user
        }
        await this._callback('on_user_list')
        break
      }
      case 'msg':
        await this._callback('on_msg', msg.user, msg.data)
        break
      case 'part':
        await this._callback('on_user_part', msg.data)
        break
      case 'pos': {
        const posUser = this.userlist[msg.user]
        if (posUser) {
          const data = msg.data
          posUser.x = data.pos.x
          posUser.y = data.pos.y
          posUser.z = data.pos.z
          posUser.roll = data.ori.x
          posUser.yaw = data.ori.y
          posUser.pitch = data.ori.z
          posUser.state = data.state
          posUser.gesture = data.gesture
        }
        await this._callback('on_user_pos', msg.user, msg.data)
        break
      }
    }
  }

  async send(msg: unknown): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
      this.log(`< ${JSON.stringify(msg)}`)
    } else {
      this.log('* WebSocket not initialized or not open')
    }
  }

  async sendMsg(msg: string): Promise<void> {
    await this.send({type: 'msg', data: msg})
    await this._callback('on_self_msg', msg)
  }

  async sendPosition(): Promise<void> {
    await this.send({
      type: 'pos',
      data: {
        pos: {
          x: Number(this.x.toFixed(2)),
          y: Number(this.y.toFixed(2)),
          z: Number(this.z.toFixed(2))
        },
        ori: {
          x: Number(this.roll.toFixed(2)),
          y: Number(this.yaw.toFixed(2)),
          z: Number(this.pitch.toFixed(2))
        },
        state: this.state,
        gesture: this.gesture
      }
    })
  }

  async changeAvatar(avatar: number): Promise<void> {
    this.avatar = avatar
    await this.send({type: 'avatar', data: this.avatar})
  }

  async login(): Promise<void> {
    try {
      const response: AxiosResponse = await axios.post(`${this.webUrl}/auth/`, {
        login: this.name,
        password: 'password'
      })
      const cookie = response.headers['set-cookie']?.find((cookie) =>
        cookie.startsWith(AUTH_COOKIE)
      )
      if (cookie) {
        this.cookiejar[AUTH_COOKIE] = cookie.split(';')[0].split('=')[1]
      }
    } catch (error) {
      console.error('Login failed:', error)
    }
  }

  async getWorldList(): Promise<void> {
    try {
      const response: AxiosResponse<WorldData[]> = await axios.get(
        `${this.webUrl}/world/`,
        {
          headers: {
            Cookie: `${AUTH_COOKIE}=${this.cookiejar[AUTH_COOKIE]}`
          }
        }
      )
      this.worldlist = Object.fromEntries(
        response.data.map((w) => [w.id, {name: w.name, users: w.users}])
      )
    } catch (error) {
      console.error('Failed to get world list:', error)
    }
  }

  async worldEnter(worldId: number): Promise<void> {
    try {
      const response: AxiosResponse<{id: number}> = await axios.get(
        `${this.webUrl}/world/${worldId}`,
        {
          headers: {
            Cookie: `${AUTH_COOKIE}=${this.cookiejar[AUTH_COOKIE]}`
          }
        }
      )
      this.world = response.data.id
    } catch (error) {
      console.error('Failed to enter world:', error)
    }
  }

  async connect(): Promise<void> {
    await this.login()
    if (!this.cookiejar[AUTH_COOKIE]) {
      return
    }
    await this.getWorldList()

    this.ws = new WebSocket(this.wsUrl, {
      headers: {
        Cookie: `${AUTH_COOKIE}=${this.cookiejar[AUTH_COOKIE]}`
      }
    })

    this.ws.on('open', async () => {
      try {
        this.log('@ Connected')
        this.connected = true
        await this._callback('on_connected')
      } catch (error) {
        console.error('Error in open handler:', error)
      }
    })

    this.ws.on('message', async (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString())
        await this._processMsg(msg)
      } catch (error) {
        console.error('Error handling WebSocket message:', error)
      }
    })

    this.ws.on('close', async () => {
      try {
        this.connected = false
        this.log('@ Disconnected')
        await this._callback('on_disconnected')
      } catch (error) {
        console.error('Error in close handler:', error)
      }
    })

    this.ws.on('error', (error: Error) => {
      console.error('WebSocket error:', error)
    })
  }

  run(): void {
    this.connect().catch(console.error)
  }
}

export {Bot, User}
