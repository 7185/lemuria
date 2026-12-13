import type {LookupFunction} from 'node:net'
import {HttpService} from '@nestjs/axios'
import {CACHE_MANAGER, Cache} from '@nestjs/cache-manager'
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException
} from '@nestjs/common'
import ipaddr from 'ipaddr.js'
import {lookup as dnsLookup} from 'node:dns'
import {Agent as HttpAgent} from 'node:http'
import {Agent as HttpsAgent} from 'node:https'
import {isIP} from 'node:net'
import {firstValueFrom} from 'rxjs'
import {config} from '../app.config.js'

export interface ProxiedMedia {
  data: Buffer
  contentType: string
}

export const isPrivateIp = (rawIp: string): boolean => {
  try {
    return (
      ipaddr.process(rawIp.replace(/^\[|\]$/g, '').split('%')[0]).range() !==
      'unicast'
    )
  } catch {
    return true
  }
}

export const parsePublicUrl = (rawUrl: string): URL => {
  if (!rawUrl) {
    throw new BadRequestException('Missing url parameter')
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new BadRequestException('Invalid url parameter')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException('Unsupported URL protocol')
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException('Credentials in URL are not allowed')
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && isPrivateIp(host)) {
    throw new ForbiddenException('Target host is not allowed')
  }
  return parsed
}

const ssrfLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, {...options, all: true}, (err, addresses) => {
    if (err) {
      callback(err, '', 4)
      return
    }
    if (
      addresses.length === 0 ||
      addresses.some((entry) => isPrivateIp(entry.address))
    ) {
      callback(new ForbiddenException('Target host is not allowed'), '', 4)
      return
    }
    if (options.all) {
      callback(null, addresses)
    } else {
      callback(null, addresses[0].address, addresses[0].family)
    }
  })
}

const safeHttpAgent = new HttpAgent({keepAlive: true, lookup: ssrfLookup})
const safeHttpsAgent = new HttpsAgent({keepAlive: true, lookup: ssrfLookup})

@Injectable()
export class ProxyService {
  constructor(
    @Inject(CACHE_MANAGER) private cache: Cache,
    private readonly httpService: HttpService
  ) {}

  async proxify(rawUrl: string): Promise<ProxiedMedia> {
    const url = parsePublicUrl(rawUrl).toString()
    const failKey = `E-${url}`

    if (await this.cache.get(failKey)) {
      throw new NotFoundException('Cached proxy failure')
    }

    try {
      const response = await firstValueFrom(
        this.httpService.get<ArrayBuffer>(url, {
          responseType: 'arraybuffer',
          timeout: config.proxy.timeout,
          maxContentLength: config.proxy.maxBytes,
          maxRedirects: config.proxy.maxRedirects,
          httpAgent: safeHttpAgent,
          httpsAgent: safeHttpsAgent,
          beforeRedirect: (options) => {
            if (options.href) {
              parsePublicUrl(options.href)
            }
          }
        })
      )
      return {
        data: Buffer.from(response.data),
        contentType:
          (response.headers['content-type'] as string) ??
          'application/octet-stream'
      }
    } catch (err) {
      for (let cur: unknown = err; cur instanceof Error; cur = cur.cause) {
        if (cur instanceof HttpException) {
          throw cur
        }
      }
      if (err instanceof Error && err.message.includes('maxContentLength')) {
        throw new PayloadTooLargeException(
          'Proxied resource exceeds size limit'
        )
      }
      await this.cache.set(failKey, true)
      throw new NotFoundException('Failed to fetch resource')
    }
  }

  async archive(rawUrl: string, date?: string): Promise<{url: string}> {
    const url = parsePublicUrl(rawUrl).toString()
    if (date && !/^\d{4,14}$/.test(date)) {
      throw new BadRequestException('Invalid date parameter')
    }

    const cacheKey = `U-${url}`
    const cachedUrl = await this.cache.get<string>(cacheKey)
    if (cachedUrl != null) {
      if (!cachedUrl) {
        throw new NotFoundException()
      }
      return {url: cachedUrl}
    }

    const req = await firstValueFrom(
      this.httpService.get<{archived_snapshots?: {closest?: {url?: string}}}>(
        'https://archive.org/wayback/available',
        {
          params: date ? {url, timestamp: date} : {url},
          timeout: config.proxy.timeout
        }
      )
    ).catch(() => {
      throw new NotFoundException()
    })

    if (req.status === HttpStatus.OK) {
      const closest = req.data?.archived_snapshots?.closest?.url
      if (typeof closest === 'string') {
        const archivedUrl = parsePublicUrl(
          closest.replace('/http', 'im_/http')
        ).toString()
        await this.cache.set(cacheKey, archivedUrl)
        return {url: archivedUrl}
      }
      await this.cache.set(cacheKey, '')
    }

    throw new NotFoundException()
  }
}
