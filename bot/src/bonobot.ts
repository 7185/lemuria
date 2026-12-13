import {setTimeout} from 'timers/promises'
import {Bot} from './bot.ts'

const WEB_URL = process.env.LEMURIA_WEB_URL ?? 'https://lemuria.7185.fr/api/v1'
const WS_URL = process.env.LEMURIA_WS_URL ?? 'wss://lemuria.7185.fr/api/v1/ws'

class Bonobot {
  private readonly bot: Bot
  private moveSpeed = 1
  private currentMoveThread = 0

  constructor(webUrl: string, wsUrl: string) {
    this.bot = new Bot(webUrl, wsUrl, '[bonobot]', false)
    this.bot.on('connected', () => this.onConnected())
    this.bot.on('userJoin', (id) => this.onUserJoin(id))
    this.bot.on('userPart', (id) => this.onUserPart(id))
    this.bot.on('msg', (userId, msg) => this.onMsg(userId, msg))
  }

  run(): void {
    this.bot.run()
  }

  private async move(destX: number, destZ: number): Promise<void> {
    const threadId = this.currentMoveThread
    const tick = 200
    const {user} = this.bot
    const dx = destX - user.x
    const dz = destZ - user.z
    const length = Math.sqrt(dx ** 2 + dz ** 2)
    const direction = Math.atan2(dx, dz) + Math.PI
    user.state = 'walk'
    const startX = user.x
    const startZ = user.z
    const numStep = Math.max(1, Math.floor(length / this.moveSpeed))
    const xGap = dx / numStep
    const zGap = dz / numStep
    for (let i = 1; i <= numStep; i++) {
      if (threadId !== this.currentMoveThread) {
        break
      }
      const stepX = i === numStep ? destX : startX + i * xGap
      const stepZ = i === numStep ? destZ : startZ + i * zGap
      user.setPosition(stepX, user.y, stepZ, 0, direction, 0)
      await this.bot.sendPosition()
      await setTimeout(tick)
    }
    if (threadId === this.currentMoveThread) {
      user.state = 'idle'
      await this.bot.sendPosition()
    }
  }

  private async onConnected(): Promise<void> {
    await this.bot.changeAvatar(this.bot.user.avatar)
    for (const [i, w] of Object.entries(this.bot.worldlist)) {
      if (w.name === 'Village') {
        await this.bot.worldEnter(parseInt(i, 10))
        break
      }
    }
    await this.bot.sendMsg('hello')
    await this.bot.sendPosition()
  }

  private onUserJoin(userId: string): void {
    const user = this.bot.userlist[userId]
    console.log(
      `[${new Date().toISOString()}] * ${user ? user.name : userId} joined`
    )
  }

  private onUserPart(userId: string): void {
    const user = this.bot.userlist[userId]
    console.log(
      `[${new Date().toISOString()}] * ${user ? user.name : userId} left`
    )
  }

  private async onMsg(userId: string, msg: string): Promise<void> {
    const user = this.bot.userlist[userId]
    console.log(
      `[${new Date().toISOString()}] <${user ? user.name : userId}> ${msg}`
    )

    if (user?.name === this.bot.user.name) {
      return
    }

    const [command, ...args] = msg.split(' ')
    const self = this.bot.user

    switch (command) {
      case '!list': {
        const l = Object.entries(this.bot.userlist)
          .map(([i, u]) => `${u.name}(${u.avatar}:${i})`)
          .join(' ')
        await this.bot.sendMsg(l)
        break
      }
      case '!pos':
        await this.bot.sendMsg(`${self.x},${self.y},${self.z}`)
        break
      case '!come': {
        if (!user) {
          await this.bot.sendMsg("Sorry, I don't know who you are.")
          break
        }
        if (user.world !== self.world) {
          const worldName = self.world
            ? this.bot.worldlist[self.world]?.name
            : 'Nowhere'
          await this.bot.sendMsg(`Sorry, I'm on ${worldName}...`)
          break
        }
        await this.bot.sendMsg('Coming...')
        this.currentMoveThread++
        this.move(user.x, user.z).catch(console.error)
        break
      }
      case '!whereami': {
        if (user) {
          await this.bot.sendMsg(`${user.x},${user.y},${user.z}`)
        } else {
          await this.bot.sendMsg("Sorry, I don't know who you are.")
        }
        break
      }
      case '!speed': {
        const parsed = parseInt(args[0], 10)
        this.moveSpeed =
          Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 100) : 1
        await this.bot.sendMsg(`Running at ${this.moveSpeed}`)
        break
      }
      case '!change':
        await this.bot.changeAvatar(Math.floor(Math.random() * 17))
        break
    }
  }
}

const b = new Bonobot(WEB_URL, WS_URL)
b.run()
