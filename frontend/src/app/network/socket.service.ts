import type {Subscription} from 'rxjs'
import type {WebSocketSubject} from 'rxjs/webSocket'
import {inject, Service} from '@angular/core'
import {TranslocoService} from '@jsverse/transloco'
import {interval, Subject} from 'rxjs'
import {webSocket} from 'rxjs/webSocket'
import {Vector3} from 'three'
import type {User} from '../user/user.model'
import {environment} from '../../environments/environment'
import {EngineService} from '../engine/engine.service'
import {UserService} from '../user/user.service'

export interface PositionPayload {
  pos: Vector3
  ori: Vector3
  state: string
  gesture: string | null
}

export type Message =
  | {type: 'list'; data: User[]}
  | {type: 'pos'; user?: string; data: PositionPayload}
  | {type: 'avatar'; user?: string; data: number}
  | {
      type: 'msg' | 'join' | 'part' | 'err' | 'info'
      user?: string
      data: string
    }

@Service()
export class SocketService {
  messages = new Subject<Message>()
  connected = false

  private readonly engineSvc = inject(EngineService)
  private readonly userSvc = inject(UserService)
  private readonly translocoSvc = inject(TranslocoService)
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
  private posTimer: Subscription
  private lastSentPos: [Vector3, Vector3] = [new Vector3(), new Vector3()]
  private lastSentGesture: string = null
  private lastSentState: string = null

  private tmpPosToSend: [Vector3, Vector3] = [new Vector3(), new Vector3()]

  connect() {
    if (this.connected || this.connecting) {
      return
    }
    this.connecting = true
    this.lastCloseCode = null
    this.socket.subscribe({
      next: (msg: Message) => {
        this.connected = true
        this.connecting = false
        this.handleMessage(msg)
      },
      error: () => {
        const key =
          this.lastCloseCode === 4000 ? 'sessionReplaced' : 'connectionLost'
        this.messages.next({
          type: 'err',
          data: this.translocoSvc.translate(key)
        })
        this.disconnect()
      },
      complete: () => {
        const key =
          this.lastCloseCode === 4000 ? 'sessionReplaced' : 'disconnected'
        this.messages.next({
          type: 'err',
          data: this.translocoSvc.translate(key)
        })
        this.disconnect()
      }
    })
    this.posTimer = interval(200).subscribe(() => {
      if (!this.connected) {
        return
      }
      const {gesture, state} = this.engineSvc

      for (const [i, vec] of this.engineSvc.position.entries()) {
        this.tmpPosToSend[i].fromArray(vec.toArray().map((v) => +v.toFixed(2)))
      }

      if (
        !this.lastSentPos[0].equals(this.tmpPosToSend[0]) ||
        !this.lastSentPos[1].equals(this.tmpPosToSend[1]) ||
        gesture !== this.lastSentGesture ||
        state !== this.lastSentState
      ) {
        this.sendMessage({
          type: 'pos',
          data: {
            pos: this.tmpPosToSend[0],
            ori: this.tmpPosToSend[1],
            state,
            gesture
          }
        })
        this.lastSentPos[0].copy(this.tmpPosToSend[0])
        this.lastSentPos[1].copy(this.tmpPosToSend[1])
        this.lastSentGesture = gesture
        this.lastSentState = state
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
    this.connected = false
    this.connecting = false
    this.lastSentState = null
    this.lastSentGesture = null
    this.userSvc.clearList()
    this.posTimer?.unsubscribe()
  }

  close() {
    this.socket.complete()
    this.disconnect()
  }
}
