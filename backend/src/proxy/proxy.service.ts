import type {AxiosResponse} from 'axios'
import type {Observable} from 'rxjs'
import {HttpService} from '@nestjs/axios'
import {CACHE_MANAGER, Cache} from '@nestjs/cache-manager'
import {HttpStatus, Inject, Injectable} from '@nestjs/common'
import {catchError, from, map, mergeMap, of, throwError} from 'rxjs'

@Injectable()
export class ProxyService {
  constructor(
    @Inject(CACHE_MANAGER) private cache: Cache,
    private readonly httpService: HttpService
  ) {}

  proxify(url: string): Observable<AxiosResponse<ArrayBuffer>> {
    const failKey = `E-${url}`
    return from(this.cache.get(failKey)).pipe(
      mergeMap((failed) => {
        if (failed) {
          return throwError(() => new Error('Cached proxy failure'))
        }
        return this.httpService
          .get<ArrayBuffer>(url, {responseType: 'arraybuffer'})
          .pipe(
            catchError((err) =>
              from(this.cache.set(failKey, true)).pipe(
                mergeMap(() => throwError(() => err))
              )
            )
          )
      })
    )
  }

  async archive(url: string, date: string) {
    const cacheKey = `U-${url}`
    const cachedUrl = await this.cache.get(cacheKey)

    if (cachedUrl != null) {
      return of(cachedUrl ? {url: cachedUrl} : {})
    }

    return this.httpService
      .get(`https://archive.org/wayback/available?url=${url}&timestamp=${date}`)
      .pipe(
        map(async (req) => {
          if (req.status === HttpStatus.OK) {
            try {
              const archivedUrl =
                req.data.archived_snapshots.closest.url.replace(
                  '/http',
                  'im_/http'
                )
              await this.cache.set(cacheKey, archivedUrl)
              return {url: archivedUrl}
            } catch {
              await this.cache.set(cacheKey, '')
              return {}
            }
          } else {
            await this.cache.set(cacheKey, '')
            return {}
          }
        })
      )
  }
}
