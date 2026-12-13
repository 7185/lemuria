import type {Subscription} from 'rxjs'
import type {WebSocketSubject} from 'rxjs/webSocket'
import type {Vector3Like} from 'three'
import {inject, Service} from '@angular/core'
import {Subject} from 'rxjs'
import {webSocket} from 'rxjs/webSocket'
import type {User} from '../user/user.model'
import {environment} from '../../environments/environment'
import {UserService} from '../user/user.service'

export interface PositionPayload {
  pos: Vector3Like
  ori: Vector3Like
  state: string
  gesture: string | null
}

export type SocketErrorKey =
  | 'sessionReplaced'
  | 'connectionLost'
  | 'disconnected'

export type Message =
  | {type: 'list'; data: User[]}
  | {type: 'pos'; user?: string; data: PositionPayload}
  | {type: 'avatar'; user?: string; data: number}
  | {
      type: 'msg' | 'join' | 'part' | 'err' | 'info'
      user?: string
      data: string
      key?: SocketErrorKey
    }

@Service()
export class SocketService {
  messages = new Subject<Message>()
  connected = false

  private readonly userSvc = inject(UserService)
  private socketSub: Subscription | null = null
  private connecting = false
  private lastCloseCode: number | null = null
  private socket: WebSocketSubject<Message> = webSocket({
    url: environment.url.websocket,
    closeObserver: {
      next: (event: CloseEvent) => {
        this.lastCloseCode = event.code
      }
    }
  })

  connect() {
    if (this.connected || this.connecting) {
      return
    }
    this.connecting = true
    this.lastCloseCode = null
    this.socketSub = this.socket.subscribe({
      next: (msg: Message) => {
        this.connected = true
        this.connecting = false
        this.handleMessage(msg)
      },
      error: () => {
        const key: SocketErrorKey =
          this.lastCloseCode === 4000 ? 'sessionReplaced' : 'connectionLost'
        this.messages.next({type: 'err', data: '', key})
        this.disconnect()
      },
      complete: () => {
        const key: SocketErrorKey =
          this.lastCloseCode === 4000 ? 'sessionReplaced' : 'disconnected'
        this.messages.next({type: 'err', data: '', key})
        this.disconnect()
      }
    })
  }

  handleMessage(msg: Message) {
    if (msg.type === 'list') {
      this.userSvc.refreshList(msg.data)
    } else if (msg.type === 'pos') {
      this.userSvc.setPosition(
        msg.user,
        [msg.data.pos, msg.data.ori],
        msg.data.state,
        msg.data.gesture
      )
    } else if (msg.type === 'avatar') {
      this.userSvc.setAvatar(msg.user, msg.data)
    } else {
      this.messages.next(msg)
    }
  }

  sendMessage(msg: Message) {
    if (this.connected) {
      this.socket.next(msg)
    }
  }

  disconnect() {
    this.socketSub = null
    this.connected = false
    this.connecting = false
    this.userSvc.clearList()
  }

  close() {
    if (this.connected) {
      this.socket.complete()
    } else if (this.connecting) {
      this.socketSub?.unsubscribe()
    }
    this.disconnect()
  }
}
