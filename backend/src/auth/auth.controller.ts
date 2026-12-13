import type {NodeResponse} from '@nestjs/platform-node'
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Res
} from '@nestjs/common'
import type {User} from '../user/user.js'
import {config} from '../app.config.js'
import {UserService} from '../user/user.service.js'
import {extractCookie} from '../utils/utils.js'
import {AuthRequired, CurrentUser} from './auth.guard.js'
import {AuthService} from './auth.service.js'

@Controller('/api/v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly userService: UserService
  ) {}

  @Get('/')
  @AuthRequired()
  authSession(@CurrentUser() user: User) {
    return {id: user.id, name: user.name}
  }

  @Post('/')
  @HttpCode(HttpStatus.OK)
  authLogin(
    @Body() params: {login?: string; password?: string} | undefined,
    @Res({passthrough: true}) res: NodeResponse
  ) {
    const login =
      typeof params?.login === 'string' ? params.login.trim().slice(0, 32) : ''
    const user = this.userService.login(login)
    res.cookie(
      config.cookie.accessName,
      this.authService.signToken(user.id, 'access'),
      this.cookieOptions(config.cookie.accessPath)
    )
    res.cookie(
      config.cookie.refreshName,
      this.authService.signToken(user.id, 'refresh'),
      this.cookieOptions(config.cookie.refreshPath)
    )
    return user
  }

  @Delete('/')
  @HttpCode(HttpStatus.OK)
  authLogout(
    @Headers('cookie') cookie: string,
    @Res({passthrough: true}) res: NodeResponse
  ) {
    const token = extractCookie(cookie, config.cookie.accessName)
    const user = this.authService.getUserFromToken(token, 'access')
    res.clearCookie(
      config.cookie.accessName,
      this.cookieOptions(config.cookie.accessPath)
    )
    res.clearCookie(
      config.cookie.refreshName,
      this.cookieOptions(config.cookie.refreshPath)
    )
    if (user) {
      this.userService.logout(user.id)
    }
    return {}
  }

  @Post('/renew')
  @HttpCode(HttpStatus.OK)
  @AuthRequired('refresh')
  authRenew(
    @CurrentUser() user: User,
    @Res({passthrough: true}) res: NodeResponse
  ) {
    res.cookie(
      config.cookie.accessName,
      this.authService.signToken(user.id, 'access'),
      this.cookieOptions(config.cookie.accessPath)
    )
    return {id: user.id, name: user.name}
  }

  private cookieOptions(path: string) {
    return {
      httpOnly: true,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      path
    }
  }
}
