import {HttpService} from '@nestjs/axios'
import {CACHE_MANAGER} from '@nestjs/cache-manager'
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException
} from '@nestjs/common'
import {Test, TestingModule} from '@nestjs/testing'
import {of, throwError} from 'rxjs'
import {config} from '../app.config.js'
import {isPrivateIp, parsePublicUrl, ProxyService} from './proxy.service.js'

describe('ProxyService', () => {
  let service: ProxyService
  let cacheStore: Map<string, unknown>
  let mockHttpService: {get: ReturnType<typeof vi.fn>}

  beforeEach(async () => {
    cacheStore = new Map()
    mockHttpService = {get: vi.fn()}

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProxyService,
        {provide: HttpService, useValue: mockHttpService},
        {
          provide: CACHE_MANAGER,
          useValue: {
            get: vi.fn(async (key: string) => cacheStore.get(key)),
            set: vi.fn(async (key: string, value: unknown) => {
              cacheStore.set(key, value)
            })
          }
        }
      ]
    }).compile()

    service = module.get<ProxyService>(ProxyService)
  })

  it('should be defined', () => {
    expect(service).toBeDefined()
  })

  describe('isPrivateIp', () => {
    it.each([
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      'fc00::1',
      'fe80::1',
      'ff02::1',
      'not-an-ip'
    ])('should reject private or special IP %s', (ip) => {
      expect(isPrivateIp(ip)).toBe(true)
    })

    it.each([
      '1.1.1.1',
      '8.8.8.8',
      '93.184.216.34',
      '2001:4860:4860::8888',
      '::ffff:8.8.8.8'
    ])('should allow public IP %s', (ip) => {
      expect(isPrivateIp(ip)).toBe(false)
    })
  })

  describe('parsePublicUrl', () => {
    it('should accept public http/https URLs', () => {
      expect(parsePublicUrl('https://example.com/a.png').hostname).toBe(
        'example.com'
      )
    })

    it.each([
      '',
      'not a url',
      'file:///etc/passwd',
      'ftp://example.com/file',
      'http://user:pass@example.com/file'
    ])('should reject invalid URL "%s"', (badUrl) => {
      expect(() => parsePublicUrl(badUrl)).toThrow(BadRequestException)
    })

    it('should reject private IP literals', () => {
      expect(() =>
        parsePublicUrl('http://169.254.169.254/latest/meta-data/')
      ).toThrow(ForbiddenException)
      expect(() => parsePublicUrl('http://[::1]:8080/livez')).toThrow(
        ForbiddenException
      )
    })
  })

  describe('proxify', () => {
    it('should block private IP without polluting cache', async () => {
      await expect(
        service.proxify('http://127.0.0.1:8080/livez')
      ).rejects.toThrow(ForbiddenException)
      expect(mockHttpService.get).not.toHaveBeenCalled()
      expect(cacheStore.size).toBe(0)
    })

    it('should return 413 when maxContentLength is exceeded', async () => {
      mockHttpService.get.mockReturnValueOnce(
        throwError(
          () => new Error('maxContentLength size of 10485760 exceeded')
        )
      )
      await expect(
        service.proxify('https://example.com/huge.png')
      ).rejects.toThrow(PayloadTooLargeException)
      expect(cacheStore.size).toBe(0)
    })

    it('should fetch valid media with SSRF agents and cache upstream errors', async () => {
      const payload = Buffer.from('png-bytes')
      mockHttpService.get.mockReturnValueOnce(
        of({
          status: 200,
          headers: {'content-type': 'image/png'},
          data: payload
        })
      )

      const proxied = await service.proxify('https://example.com/ok.png')
      expect(proxied).toEqual({data: payload, contentType: 'image/png'})
      expect(mockHttpService.get).toHaveBeenCalledWith(
        'https://example.com/ok.png',
        expect.objectContaining({
          responseType: 'arraybuffer',
          timeout: config.proxy.timeout,
          maxContentLength: config.proxy.maxBytes,
          maxRedirects: config.proxy.maxRedirects
        })
      )

      mockHttpService.get.mockReturnValueOnce(
        throwError(() => new Error('upstream 500'))
      )
      await expect(
        service.proxify('https://example.com/fail.png')
      ).rejects.toThrow(NotFoundException)
      expect(cacheStore.get('E-https://example.com/fail.png')).toBe(true)
    })
  })

  describe('archive', () => {
    it('should validate url/date and encode Wayback query safely', async () => {
      await expect(service.archive('javascript:alert(1)')).rejects.toThrow(
        BadRequestException
      )
      await expect(
        service.archive('https://example.com/pic.jpg', 'bad-date')
      ).rejects.toThrow(BadRequestException)

      mockHttpService.get.mockReturnValueOnce(
        of({
          status: 200,
          data: {
            archived_snapshots: {
              closest: {
                url: 'https://web.archive.org/web/20050101000000/http://example.com/pic.jpg'
              }
            }
          }
        })
      )

      const result = await service.archive(
        'https://example.com/pic.jpg?a=1&b=2',
        '20050101'
      )
      expect(result).toEqual({
        url: 'https://web.archive.org/web/20050101000000im_/http://example.com/pic.jpg'
      })
      expect(mockHttpService.get).toHaveBeenCalledWith(
        'https://archive.org/wayback/available',
        {
          params: {
            url: 'https://example.com/pic.jpg?a=1&b=2',
            timestamp: '20050101'
          },
          timeout: config.proxy.timeout
        }
      )

      // Transient network error must not cache empty result and defaults timestamp to 199501
      mockHttpService.get.mockReturnValueOnce(
        throwError(() => new Error('timeout'))
      )
      await expect(
        service.archive('https://example.com/transient.jpg')
      ).rejects.toThrow(NotFoundException)
      expect(mockHttpService.get).toHaveBeenLastCalledWith(
        'https://archive.org/wayback/available',
        {
          params: {
            url: 'https://example.com/transient.jpg',
            timestamp: '199501'
          },
          timeout: config.proxy.timeout
        }
      )
      expect(cacheStore.has('U-https://example.com/transient.jpg')).toBe(false)
    })
  })

  it('should unwrap nested HttpException causes on blocked redirects without caching failure', async () => {
    const blocked = new ForbiddenException('Private address blocked')
    const redirectErr = new Error('Redirect failed', {cause: blocked})
    const axiosErr = new Error('Axios error', {cause: redirectErr})
    mockHttpService.get.mockReturnValueOnce(throwError(() => axiosErr))

    await expect(
      service.proxify('https://example.com/redirect-to-internal')
    ).rejects.toThrow(ForbiddenException)
    expect(cacheStore.has('E-https://example.com/redirect-to-internal')).toBe(
      false
    )
  })
})
