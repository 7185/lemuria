import type {Observable} from 'rxjs'
import {HttpClient} from '@angular/common/http'
import {inject, Service} from '@angular/core'
import {map} from 'rxjs'
import type {LightData} from './lighting.service'
import type {SkyData} from './sky.service'
import type {TerrainData} from './terrain.service'
import type {WaterData} from './water.service'
import {environment} from '../../environments/environment'

export interface WorldSummary {
  id: number
  name: string
  users: number
}

export interface WorldData {
  id: number
  name: string
  sky: SkyData
  path: string
  welcome?: string
  terrain?: TerrainData
  entry?: string
  gravity?: number
  water?: WaterData
  light: LightData
}

export type PropEntry = [
  number,
  number,
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  string?,
  string?
]

export type TerrainPageData = Record<number, [number, number]>

export interface PropBounds {
  minX?: number
  maxX?: number
  minZ?: number
  maxZ?: number
}

@Service()
export class WorldApiService {
  private readonly http = inject(HttpClient)
  private readonly baseUrl = `${environment.url.server}/world`

  getWorlds(): Observable<WorldSummary[]> {
    return this.http.get<WorldSummary[]>(`${this.baseUrl}/`)
  }

  getWorld(worldId: number): Observable<WorldData> {
    return this.http.get<WorldData>(`${this.baseUrl}/${worldId}`)
  }

  getProps(
    worldId: number,
    bounds: PropBounds
  ): Observable<{entries: PropEntry[]}> {
    const params: Record<string, number> = {}
    if (bounds.minX != null) {
      params['min_x'] = bounds.minX
    }
    if (bounds.maxX != null) {
      params['max_x'] = bounds.maxX
    }
    if (bounds.minZ != null) {
      params['min_z'] = bounds.minZ
    }
    if (bounds.maxZ != null) {
      params['max_z'] = bounds.maxZ
    }
    return this.http.get<{entries: PropEntry[]}>(
      `${this.baseUrl}/${worldId}/props`,
      {params}
    )
  }

  getTerrain(
    worldId: number,
    pageX: number,
    pageZ: number
  ): Observable<TerrainPageData> {
    return this.http.get<TerrainPageData>(
      `${this.baseUrl}/${worldId}/terrain`,
      {params: {page_x: pageX, page_z: pageZ}}
    )
  }

  getAvatarsDat(path: string): Observable<string> {
    return this.http
      .get(`${path}/avatars/avatars.dat`, {responseType: 'arraybuffer'})
      .pipe(
        map((buffer) => {
          try {
            return new TextDecoder('utf-8', {fatal: true}).decode(buffer)
          } catch {
            return new TextDecoder('windows-1252').decode(buffer)
          }
        })
      )
  }
}
