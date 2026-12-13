import {Component, computed, inject, signal, viewChild} from '@angular/core'
import {takeUntilDestroyed} from '@angular/core/rxjs-interop'
import {FormsModule} from '@angular/forms'
import {MatIconButton} from '@angular/material/button'
import {MatFormField, MatPrefix} from '@angular/material/form-field'
import {MatInput, MatLabel} from '@angular/material/input'
import {FaIconComponent} from '@fortawesome/angular-fontawesome'
import {faComments} from '@fortawesome/free-solid-svg-icons'
import {
  VirtualScrollerComponent,
  VirtualScrollerModule
} from '@iharbeck/ngx-virtual-scroller'
import {
  provideTranslocoScope,
  TranslocoDirective,
  TranslocoService
} from '@jsverse/transloco'
import type {Message} from '../../network/socket.service'
import {SocketService} from '../../network/socket.service'
import {SettingsService} from '../../settings/settings.service'
import {UserService} from '../../user/user.service'
import {LinkifyPipe} from '../../utils/linkify.pipe'

@Component({
  imports: [
    TranslocoDirective,
    MatIconButton,
    MatInput,
    MatLabel,
    MatFormField,
    MatPrefix,
    FaIconComponent,
    FormsModule,
    VirtualScrollerModule,
    LinkifyPipe
  ],
  providers: [
    provideTranslocoScope({scope: 'ui/ui-chat-zone', alias: 'chat-zone'})
  ],
  host: {
    '[class.active]': 'chatActive()',
    '[class.vertical]': 'verticalChat()',
    '[class.horizontal]': '!verticalChat()'
  },
  selector: 'app-ui-chat-zone',
  templateUrl: './ui-chat-zone.component.html',
  styleUrl: './ui-chat-zone.component.scss'
})
export class UiChatZoneComponent {
  private virtualScroller = viewChild<VirtualScrollerComponent>(
    VirtualScrollerComponent
  )

  protected readonly socket = inject(SocketService)
  protected readonly userSvc = inject(UserService)
  private readonly settings = inject(SettingsService)
  private readonly translocoSvc = inject(TranslocoService)
  protected readonly icon = {faComments}
  protected messages: Message[] = []
  protected message = ''
  protected chatActive = signal(false)
  protected verticalChat = computed(
    () => this.settings.select('verticalChat')() ?? true
  )
  protected names = {}
  protected colors = {}

  constructor() {
    this.socket.messages.pipe(takeUntilDestroyed()).subscribe((msg) => {
      if (!['msg', 'err', 'join', 'part', 'info'].includes(msg.type)) {
        return
      }
      for (const u of this.userSvc.userList()) {
        this.colors[u.id] = '#' + u.id.substring(0, 6)
        this.names[u.id] = u.name
      }
      const entry =
        msg.type === 'err' && msg.key
          ? {...msg, data: this.translocoSvc.translate(msg.key)}
          : msg
      this.messages.push(entry)
      if (this.virtualScroller() == null) return
      this.virtualScroller().scrollInto(entry)
    })
  }

  activeChat() {
    this.chatActive.update((value) => !value)
  }

  send() {
    if (!this.message.length) return
    this.socket.sendMessage({type: 'msg', data: this.message})
    this.message = ''
  }
}
