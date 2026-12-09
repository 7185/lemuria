import type {NodeResponse} from '@nestjs/platform-node'
import {Controller, Get, Header, Query, Res} from '@nestjs/common'
import {AuthRequired} from '../auth/auth.guard.js'
import {ProxyService} from './proxy.service.js'

@Controller('/api/v1/proxy')
@AuthRequired()
export class ProxyController {
  constructor(private readonly proxyService: ProxyService) {}

  @Get('archive')
  mediaArchive(@Query() query: {url?: string; date?: string}) {
    return this.proxyService.archive(query.url ?? '', query.date)
  }

  @Get('url')
  @Header('x-content-type-options', 'nosniff')
  @Header('content-security-policy', "default-src 'none'")
  async mediaProxy(
    @Query() query: {url?: string},
    @Res({passthrough: true}) res: NodeResponse
  ) {
    const {data, contentType} = await this.proxyService.proxify(query.url ?? '')
    res.setHeader('content-type', contentType)
    return data
  }
}
