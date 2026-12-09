import type {LangDefinition} from '@jsverse/transloco'
import {Component, inject, model, signal} from '@angular/core'
import {toObservable} from '@angular/core/rxjs-interop'
import {FormsModule} from '@angular/forms'
import {MatButton} from '@angular/material/button'
import {MatCheckbox} from '@angular/material/checkbox'
import {
  MatDialogActions,
  MatDialogClose,
  MatDialogContent,
  MatDialogTitle
} from '@angular/material/dialog'
import {MatFormField} from '@angular/material/form-field'
import {MatInput, MatLabel} from '@angular/material/input'
import {MatOption, MatSelect} from '@angular/material/select'
import {
  provideTranslocoScope,
  TranslocoDirective,
  TranslocoService
} from '@jsverse/transloco'
import {EngineService} from '../../engine/engine.service'
import {SettingsService} from '../../settings/settings.service'
import {LightingService} from '../../world/lighting.service'

@Component({
  imports: [
    TranslocoDirective,
    FormsModule,
    MatButton,
    MatCheckbox,
    MatDialogActions,
    MatDialogClose,
    MatDialogContent,
    MatDialogTitle,
    MatInput,
    MatLabel,
    MatOption,
    MatSelect,
    MatFormField
  ],
  providers: [
    provideTranslocoScope({scope: 'ui/ui-settings', alias: 'settings'})
  ],
  selector: 'app-ui-settings',
  templateUrl: './ui-settings.component.html',
  styleUrl: './ui-settings.component.scss'
})
export class UiSettingsComponent {
  maxFps: number
  maxLights: number
  private readonly engineSvc = inject(EngineService)
  private readonly lightingSvc = inject(LightingService)
  private readonly settings = inject(SettingsService)
  private readonly translocoSvc = inject(TranslocoService)
  protected archivedMedia = signal<boolean>(
    this.settings.get('archivedMedia') ?? false
  )
  protected textureFiltering = signal<boolean>(
    this.settings.get('textureFiltering') ?? true
  )
  protected verticalChat = signal<boolean>(
    this.settings.get('verticalChat') ?? true
  )
  protected language = model(
    this.settings.get('lang') ?? this.translocoSvc.getActiveLang()
  )
  protected languages =
    this.translocoSvc.getAvailableLangs() as LangDefinition[]

  constructor() {
    toObservable(this.language).subscribe((lang) => {
      this.translocoSvc.setActiveLang(lang)
      this.settings.set('lang', lang)
    })
    toObservable(this.textureFiltering).subscribe((textureFiltering) => {
      this.settings.set('textureFiltering', textureFiltering)
    })
    toObservable(this.verticalChat).subscribe((verticalChat) => {
      this.settings.set('verticalChat', verticalChat)
    })
    this.maxFps = this.engineSvc.maxFps()
    this.maxLights = this.lightingSvc.maxLights()
  }

  save() {
    const fps = Number(this.maxFps)
    const hasLights =
      this.maxLights != null && String(this.maxLights).trim() !== ''
    const lights = hasLights ? Number(this.maxLights) : NaN
    this.engineSvc.maxFps.set(
      Number.isFinite(fps) && fps >= 1
        ? Math.min(Math.round(fps), 240)
        : this.engineSvc.maxFps()
    )
    this.lightingSvc.maxLights.set(
      Number.isFinite(lights) && lights >= 0
        ? Math.min(Math.round(lights), 32)
        : this.lightingSvc.maxLights()
    )
    this.settings.set('archivedMedia', this.archivedMedia() ?? false)
  }
}
