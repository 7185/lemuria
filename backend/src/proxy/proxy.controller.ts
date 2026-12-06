import type {NodeResponse} from '@nestjs/platform-node'
import {
  Controller,
  Get,
  Header,
  Headers,
  Query,
  Res,
  UnauthorizedException
} from '@nestjs/common'
import {UserService} from '../user/user.service.js'
import {ProxyService} from './proxy.service.js'

@Controller('/api/v1/proxy')
export class ProxyController {
  constructor(
    private readonly proxyService: ProxyService,
    private readonly userService: UserService
  ) {}

  @Get('archive')
  mediaArchive(
    @Headers('cookie') cookie: string | undefined,
    @Query() query: {url?: string; date?: string}
  ) {
    this.requireAuth(cookie)
    return this.proxyService.archive(query.url ?? '', query.date)
  }

  @Get('url')
  @Header('x-content-type-options', 'nosniff')
  @Header('content-security-policy', "default-src 'none'")
  async mediaProxy(
    @Headers('cookie') cookie: string | undefined,
    @Query() query: {url?: string},
    @Res({passthrough: true}) res: NodeResponse
  ) {
    this.requireAuth(cookie)
    const {data, contentType} = await this.proxyService.proxify(query.url ?? '')
    res.setHeader('content-type', contentType)
    return data
  }

  private requireAuth(cookie?: string) {
    if (!this.userService.getUserFromAccessCookie(cookie ?? '').id) {
      throw new UnauthorizedException()
    }
  }
}
