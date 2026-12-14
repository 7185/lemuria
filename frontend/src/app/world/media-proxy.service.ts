import {HttpClient} from '@angular/common/http'
import {inject, Service} from '@angular/core'
import {catchError, EMPTY, from, mergeMap, Subject, tap} from 'rxjs'
import {AudioLoader, ImageBitmapLoader} from 'three'
import {environment} from '../../environments/environment'
import {SettingsService} from '../settings/settings.service'

interface ImageQueueItem {
  url: string
  archiveDate?: number
  onLoad: (bitmap: ImageBitmap) => void
}

interface ArchiveQueueItem {
  url: string
  date: number
  onResolved: (archivedUrl: string) => void
}

const REMOTE_URL = /.+\..+\/.+/
const MAX_PARALLEL_API_CALLS = 2

@Service()
export class MediaProxyService {
  private readonly http = inject(HttpClient)
  private readonly settings = inject(SettingsService)
  private readonly audioLoader = new AudioLoader()
  private readonly imageLoader = new ImageBitmapLoader().setOptions({
    imageOrientation: 'flipY'
  })
  private readonly proxyImageQueue = new Subject<ImageQueueItem>()
  private readonly archiveQueue = new Subject<ArchiveQueueItem>()

  constructor() {
    this.proxyImageQueue
      .pipe(
        mergeMap((item) => this.loadRemoteImage(item), MAX_PARALLEL_API_CALLS)
      )
      .subscribe()

    this.archiveQueue
      .pipe(
        mergeMap(
          (item) => this.lookupArchive(item).pipe(catchError(() => EMPTY)),
          MAX_PARALLEL_API_CALLS
        )
      )
      .subscribe()
  }

  loadImage(
    resource: string,
    basePath: string,
    onLoad: (bitmap: ImageBitmap) => void,
    archiveDate?: number
  ) {
    if (REMOTE_URL.test(resource)) {
      this.proxyImageQueue.next({url: resource, archiveDate, onLoad})
      return
    }
    this.imageLoader.load(`${basePath}/${resource}`, onLoad)
  }

  loadAudio(
    resource: string,
    basePath: string,
    onLoad: (buffer: AudioBuffer) => void,
    archiveDate?: number
  ) {
    const isRemote = REMOTE_URL.test(resource)
    const url = isRemote ? this.proxyUrl(resource) : `${basePath}/${resource}`
    this.audioLoader.load(url, onLoad, undefined, () => {
      if (isRemote) {
        this.enqueueArchive(resource, archiveDate, (archivedUrl) =>
          this.audioLoader.load(this.proxyUrl(archivedUrl), onLoad)
        )
      }
    })
  }

  private proxyUrl(remote: string): string {
    return `${environment.url.mediaProxy}${encodeURIComponent(remote)}`
  }

  private enqueueArchive(
    url: string,
    date: number | undefined,
    onResolved: (archivedUrl: string) => void
  ) {
    if (date != null && this.settings.get('archivedMedia')) {
      this.archiveQueue.next({url, date, onResolved})
    }
  }

  private loadRemoteImage({url, archiveDate, onLoad}: ImageQueueItem) {
    return from(this.imageLoader.loadAsync(this.proxyUrl(url))).pipe(
      tap(onLoad),
      catchError(() => {
        this.enqueueArchive(url, archiveDate, (archivedUrl) =>
          this.proxyImageQueue.next({url: archivedUrl, onLoad})
        )
        return EMPTY
      })
    )
  }

  private lookupArchive({url, date, onResolved}: ArchiveQueueItem) {
    const archiveUrl = environment.url.mediaArchive
      .replace('$1', encodeURIComponent(url))
      .replace(
        '$2',
        new Date(date * 1000).toISOString().substring(0, 10).replaceAll('-', '')
      )
    return this.http.get<{url?: string}>(archiveUrl).pipe(
      tap((res) => {
        if (res?.url != null) {
          onResolved(res.url)
        }
      })
    )
  }
}
