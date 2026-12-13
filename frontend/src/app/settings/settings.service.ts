import type {Signal, WritableSignal} from '@angular/core'
import {Service, signal} from '@angular/core'
import type {PressedKey} from '../engine/inputsystem.service'

export interface SavedLocation {
  world: string
  position: string
}

export interface SavedTeleport extends SavedLocation {
  name: string
}

export interface SettingsSchema {
  archivedMedia: boolean
  avatar: [number, number][]
  camera: number
  expiration: number
  home: SavedLocation
  keymap: [string, PressedKey][]
  lang: string
  login: string
  teleports: SavedTeleport[]
  textureFiltering: boolean
  verticalChat: boolean
}

export type SettingKey = keyof SettingsSchema

@Service()
export class SettingsService {
  private readonly signals = new Map<SettingKey, WritableSignal<unknown>>()

  set<K extends SettingKey>(key: K, value: SettingsSchema[K]): void {
    globalThis.localStorage.setItem(key, JSON.stringify(value))
    this.signals.get(key)?.set(value)
  }

  get<K extends SettingKey>(key: K): SettingsSchema[K] | null {
    const raw = globalThis.localStorage.getItem(key)
    if (raw == null) {
      return null
    }
    try {
      return JSON.parse(raw) as SettingsSchema[K]
    } catch {
      return null
    }
  }

  select<K extends SettingKey>(key: K): Signal<SettingsSchema[K] | null> {
    let sig = this.signals.get(key)
    if (sig == null) {
      sig = signal(this.get(key))
      this.signals.set(key, sig)
    }
    return sig.asReadonly() as Signal<SettingsSchema[K] | null>
  }
}
