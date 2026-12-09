import type {NodeResponse} from '@nestjs/platform-node'
import {Test, TestingModule} from '@nestjs/testing'
import {AuthGuard} from '../auth/auth.guard.js'
import {AuthService} from '../auth/auth.service.js'
import {ProxyController} from './proxy.controller.js'
import {ProxyService} from './proxy.service.js'

describe('ProxyController', () => {
  let controller: ProxyController
  let mockProxyService: {
    archive: ReturnType<typeof vi.fn>
    proxify: ReturnType<typeof vi.fn>
  }

  beforeEach(async () => {
    mockProxyService = {
      archive: vi.fn(),
      proxify: vi.fn()
    }

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProxyController],
      providers: [
        AuthGuard,
        {provide: ProxyService, useValue: mockProxyService},
        {provide: AuthService, useValue: {getUserFromAccessCookie: vi.fn()}}
      ]
    }).compile()

    controller = module.get<ProxyController>(ProxyController)
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })

  it('should delegate archive lookup to ProxyService', () => {
    controller.mediaArchive({url: 'https://example.com', date: '20050101'})
    expect(mockProxyService.archive).toHaveBeenCalledWith(
      'https://example.com',
      '20050101'
    )
  })

  it('should proxy media and forward content-type', async () => {
    const data = Buffer.from('img')
    mockProxyService.proxify.mockResolvedValueOnce({
      data,
      contentType: 'image/png'
    })
    const res = {setHeader: vi.fn()} as unknown as NodeResponse

    const result = await controller.mediaProxy(
      {url: 'https://example.com/a.png'},
      res
    )
    expect(result).toBe(data)
    expect(res.setHeader).toHaveBeenCalledWith('content-type', 'image/png')
  })
})
