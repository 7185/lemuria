import type {NodeResponse} from '@nestjs/platform-node'
import {UnauthorizedException} from '@nestjs/common'
import {Test, TestingModule} from '@nestjs/testing'
import {User} from '../user/user.js'
import {UserService} from '../user/user.service.js'
import {ProxyController} from './proxy.controller.js'
import {ProxyService} from './proxy.service.js'

describe('ProxyController', () => {
  let controller: ProxyController
  let mockProxyService: {
    archive: ReturnType<typeof vi.fn>
    proxify: ReturnType<typeof vi.fn>
  }
  let mockUserService: {
    getUserFromAccessCookie: ReturnType<typeof vi.fn>
  }

  beforeEach(async () => {
    mockProxyService = {
      archive: vi.fn(),
      proxify: vi.fn()
    }
    mockUserService = {
      getUserFromAccessCookie: vi.fn((cookie: string) =>
        cookie === 'valid' ? new User({id: 'u1'}) : new User()
      )
    }

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProxyController],
      providers: [
        {provide: ProxyService, useValue: mockProxyService},
        {provide: UserService, useValue: mockUserService}
      ]
    }).compile()

    controller = module.get<ProxyController>(ProxyController)
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })

  it('should reject unauthenticated requests to archive and url', async () => {
    expect(() =>
      controller.mediaArchive(undefined, {url: 'https://example.com'})
    ).toThrow(UnauthorizedException)
    await expect(
      controller.mediaProxy('invalid', {url: 'https://example.com'}, {
        setHeader: vi.fn()
      } as unknown as NodeResponse)
    ).rejects.toThrow(UnauthorizedException)
    expect(mockProxyService.archive).not.toHaveBeenCalled()
    expect(mockProxyService.proxify).not.toHaveBeenCalled()
  })

  it('should proxy media for authenticated users', async () => {
    const data = Buffer.from('img')
    mockProxyService.proxify.mockResolvedValueOnce({
      data,
      contentType: 'image/png'
    })
    const res = {setHeader: vi.fn()} as unknown as NodeResponse

    const result = await controller.mediaProxy(
      'valid',
      {url: 'https://example.com/a.png'},
      res
    )
    expect(result).toBe(data)
    expect(res.setHeader).toHaveBeenCalledWith('content-type', 'image/png')
  })
})
