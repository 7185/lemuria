import {Component, effect, inject, signal} from '@angular/core'
import {FormsModule} from '@angular/forms'
import {MatCheckbox} from '@angular/material/checkbox'
import {MatDialogContent, MatDialogTitle} from '@angular/material/dialog'
import {MatFormField} from '@angular/material/form-field'
import {MatInput, MatLabel} from '@angular/material/input'
import {MatSlider, MatSliderThumb} from '@angular/material/slider'
import {MatTab, MatTabGroup, MatTabLabel} from '@angular/material/tabs'
import {FaIconComponent} from '@fortawesome/angular-fontawesome'
import {
  faCloud,
  faMound,
  faPanorama,
  faSun,
  faWater
} from '@fortawesome/free-solid-svg-icons'
import {provideTranslocoScope, TranslocoDirective} from '@jsverse/transloco'
import {EngineService} from '../../engine/engine.service'
import {colorHexToStr, colorStrToHex, hexToRgb} from '../../utils/utils'
import {LightingService} from '../../world/lighting.service'
import {SkyService} from '../../world/sky.service'
import {TerrainService} from '../../world/terrain.service'
import {WaterService} from '../../world/water.service'
import {WorldService} from '../../world/world.service'

@Component({
  imports: [
    TranslocoDirective,
    FormsModule,
    MatCheckbox,
    MatDialogContent,
    MatDialogTitle,
    MatFormField,
    MatInput,
    MatLabel,
    MatSlider,
    MatSliderThumb,
    MatTab,
    MatTabGroup,
    MatTabLabel,
    FaIconComponent
  ],
  providers: [
    provideTranslocoScope({
      scope: 'ui/ui-world-attribs',
      alias: 'world-attribs'
    })
  ],
  selector: 'app-ui-world-attribs',
  templateUrl: './ui-world-attribs.component.html',
  styleUrl: './ui-world-attribs.component.scss'
})
export class UiWorldAttribsComponent {
  protected readonly icon = {faCloud, faMound, faPanorama, faSun, faWater}
  protected readonly skySvc = inject(SkyService)
  private readonly engineSvc = inject(EngineService)
  private readonly terrainSvc = inject(TerrainService)
  private readonly waterSvc = inject(WaterService)
  private readonly lightingSvc = inject(LightingService)
  private readonly worldSvc = inject(WorldService)

  protected gravity = signal(this.engineSvc.gravity)
  protected terrain = signal(this.terrainSvc.terrainState().enabled)
  protected fog = signal(this.lightingSvc.worldFog().enabled)
  protected terrainOffset = signal(this.terrainSvc.terrainState().offset)
  protected fogMin = signal(this.lightingSvc.worldFog().near)
  protected fogMax = signal(this.lightingSvc.worldFog().far)
  protected lightDirX = signal(this.lightingSvc.dirLightTarget[0] | 0)
  protected lightDirY = signal(this.lightingSvc.dirLightTarget[1] | 0)
  protected lightDirZ = signal(this.lightingSvc.dirLightTarget[2] | 0)
  protected fogColor = signal(colorHexToStr(this.lightingSvc.worldFog().color))
  protected ambLight = signal(colorHexToStr(this.lightingSvc.ambLightColor))
  protected dirLight = signal(colorHexToStr(this.lightingSvc.dirLightColor))
  protected water = signal(this.waterSvc.waterState().enabled)
  protected waterColor = signal(colorHexToStr(this.waterSvc.waterState().color))
  protected waterTextureBottom = signal(
    this.waterSvc.waterState().textureBottom
  )
  protected waterTextureTop = signal(this.waterSvc.waterState().textureTop)
  protected waterLevel = signal(this.waterSvc.waterState().offset)
  protected waterWaveMove = signal(this.waterSvc.waterState().waveMove)
  protected waterSurfaceMove = signal(this.waterSvc.waterState().surfaceMove)
  protected waterSpeed = signal(this.waterSvc.waterState().speed)
  protected waterOpacity = signal(this.waterSvc.waterState().opacity)
  protected waterUnderView = signal(this.waterSvc.waterState().underView)
  protected waterSoundEnter = signal(this.waterSvc.waterState().soundEnter)
  protected waterSoundExit = signal(this.waterSvc.waterState().soundExit)

  constructor() {
    effect(() => {
      this.lightingSvc.worldFog.set({
        color: colorStrToHex(this.fogColor()),
        near: this.fogMin(),
        far: this.fogMax(),
        enabled: this.fog()
      })
    })
    effect(() => {
      this.lightingSvc.ambLightColor = colorStrToHex(this.ambLight())
    })
    effect(() => {
      this.lightingSvc.dirLightColor = colorStrToHex(this.dirLight())
    })
    effect(() => {
      this.lightingSvc.dirLightTarget = [
        this.lightDirX(),
        this.lightDirY(),
        this.lightDirZ()
      ]
    })
    effect(() => {
      this.engineSvc.gravity = this.gravity()
    })
  }

  updateTerrainEnabled(enabled: boolean) {
    this.terrain.set(enabled)
    this.terrainSvc.setTerrain({enabled, offset: this.terrainOffset()})
    if (enabled) {
      const pos = this.engineSvc.playerPosition()
      this.terrainSvc.getTerrainPages(pos.x, pos.z, 1, this.worldSvc.worldId())
    }
  }

  updateTerrainOffset(offset: number) {
    this.terrainOffset.set(offset)
    this.terrainSvc.setTerrainOffset(offset)
  }

  updateWater() {
    const wasDisabled = !this.waterSvc.waterState().enabled
    this.waterSvc.setWater({
      enabled: this.water(),
      color: hexToRgb(colorStrToHex(this.waterColor())),
      offset: this.waterLevel(),
      wave_move: this.waterWaveMove(),
      surface_move: this.waterSurfaceMove(),
      speed: this.waterSpeed(),
      opacity: this.waterOpacity(),
      texture_bottom: this.waterTextureBottom(),
      texture_top: this.waterTextureTop(),
      under_view: this.waterUnderView(),
      sound_enter: this.waterSoundEnter(),
      sound_exit: this.waterSoundExit()
    })
    if (wasDisabled && this.water()) {
      const pos = this.engineSvc.playerPosition()
      this.waterSvc.getWaterPages(pos.x, pos.z, 1)
    }
  }
}
