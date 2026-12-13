import type {AxiosResponse} from 'axios'
import axios from 'axios'
import WebSocket from 'ws'

const AUTH_COOKIE = 'lemuria_token_access'

export interface UserData {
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

export interface WorldData {
  id: number
  name: string
  users: number
}

export interface PositionData {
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

export interface BotEvents {
  connected: () => void | Promise<void>
  disconnected: () => void | Promise<void>
  msg: (userId: string, msg: string) => void | Promise<void>
  selfMsg: (msg: string) => void | Promise<void>
  userAvatar: (userId: string, avatar: number) => void | Promise<void>
  userJoin: (userId: string) => void | Promise<void>
  userList: () => void | Promise<void>
  userPart: (userId: string) => void | Promise<void>
  userPos: (userId: string, data: PositionData) => void | Promise<void>
}

export class User {
  name: string
  world = 0
  x = 0
  y = 0
  z = 0
  roll = 0
  yaw = 0
  pitch = 0
  avatar = 0
  state = 'idle'
  gesture: string | null = null

  constructor(name = '') {
    this.name = name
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

export class Bot {
  readonly user: User
  readonly webUrl: string
  readonly wsUrl: string
  loggingEnabled: boolean
  connected = false
  userlist: Record<string, User> = {}
  worldlist: Record<number, {name: string; users: number}> = {}
  private ws: WebSocket | null = null
  private accessToken: string | null = null
  private readonly listeners = new Map<
    keyof BotEvents,
    ((...args: never[]) => void | Promise<void>)[]
  >()

  constructor(webUrl: string, wsUrl: string, name = '', loggingEnabled = true) {
    this.webUrl = webUrl
    this.wsUrl = wsUrl
    this.user = new User(name)
    this.loggingEnabled = loggingEnabled
  }

  log(...args: unknown[]): void {
    if (this.loggingEnabled) {
      console.log(...args)
    }
  }

  on<K extends keyof BotEvents>(event: K, listener: BotEvents[K]): void {
    const list = this.listeners.get(event) ?? []
    list.push(listener as (...args: never[]) => void | Promise<void>)
    this.listeners.set(event, list)
  }

  private async emit<K extends keyof BotEvents>(
    event: K,
    ...args: Parameters<BotEvents[K]>
  ): Promise<void> {
    const callbacks = this.listeners.get(event)
    if (!callbacks) {
      return
    }
    for (const cb of callbacks) {
      await (cb as (...a: Parameters<BotEvents[K]>) => void | Promise<void>)(
        ...args
      )
    }
  }

  private async processMsg(msg: BotMessage): Promise<void> {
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
        await this.emit('userAvatar', msg.user, msg.data)
        break
      }
      case 'join':
        await this.emit('userJoin', msg.data)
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
        await this.emit('userList')
        break
      }
      case 'msg':
        await this.emit('msg', msg.user, msg.data)
        break
      case 'part':
        await this.emit('userPart', msg.data)
        break
      case 'pos': {
        const posUser = this.userlist[msg.user]
        if (posUser) {
          const {pos, ori, state, gesture} = msg.data
          posUser.setPosition(pos.x, pos.y, pos.z, ori.x, ori.y, ori.z)
          posUser.state = state
          posUser.gesture = gesture
        }
        await this.emit('userPos', msg.user, msg.data)
        break
      }
    }
  }

  async send(msg: unknown): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const payload = JSON.stringify(msg)
      this.ws.send(payload)
      this.log('<', payload)
    } else {
      this.log('* WebSocket not initialized or not open')
    }
  }

  async sendMsg(msg: string): Promise<void> {
    await this.send({type: 'msg', data: msg})
    await this.emit('selfMsg', msg)
  }

  async sendPosition(): Promise<void> {
    const {x, y, z, roll, yaw, pitch, state, gesture} = this.user
    await this.send({
      type: 'pos',
      data: {
        pos: {
          x: Number(x.toFixed(2)),
          y: Number(y.toFixed(2)),
          z: Number(z.toFixed(2))
        },
        ori: {
          x: Number(roll.toFixed(2)),
          y: Number(yaw.toFixed(2)),
          z: Number(pitch.toFixed(2))
        },
        state,
        gesture
      }
    })
  }

  async changeAvatar(avatar: number): Promise<void> {
    this.user.avatar = avatar
    await this.send({type: 'avatar', data: avatar})
  }

  async login(): Promise<void> {
    try {
      const response: AxiosResponse = await axios.post(`${this.webUrl}/auth/`, {
        login: this.user.name,
        password: 'password'
      })
      const cookie = response.headers['set-cookie']?.find((c) =>
        c.startsWith(`${AUTH_COOKIE}=`)
      )
      if (cookie) {
        this.accessToken = cookie.split(';')[0].split('=')[1] ?? null
      }
    } catch (error) {
      console.error('Login failed:', error)
    }
  }

  private cookieHeader(): Record<string, string> {
    return {Cookie: `${AUTH_COOKIE}=${this.accessToken ?? ''}`}
  }

  async getWorldList(): Promise<void> {
    try {
      const response: AxiosResponse<WorldData[]> = await axios.get(
        `${this.webUrl}/world/`,
        {headers: this.cookieHeader()}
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
        {headers: this.cookieHeader()}
      )
      this.user.world = response.data.id
    } catch (error) {
      console.error('Failed to enter world:', error)
    }
  }

  async connect(): Promise<void> {
    await this.login()
    if (!this.accessToken) {
      return
    }
    await this.getWorldList()

    this.ws = new WebSocket(this.wsUrl, {headers: this.cookieHeader()})

    this.ws.on('open', async () => {
      try {
        this.log('@ Connected')
        this.connected = true
        await this.emit('connected')
      } catch (error) {
        console.error('Error in open handler:', error)
      }
    })

    this.ws.on('message', async (data: WebSocket.Data) => {
      try {
        const raw = data.toString()
        this.log('>', raw)
        await this.processMsg(JSON.parse(raw))
      } catch (error) {
        console.error('Error handling WebSocket message:', error)
      }
    })

    this.ws.on('close', async () => {
      try {
        this.connected = false
        this.log('@ Disconnected')
        await this.emit('disconnected')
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
