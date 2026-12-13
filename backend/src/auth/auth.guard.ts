import type {CanActivate, ExecutionContext} from '@nestjs/common'
import {
  applyDecorators,
  createParamDecorator,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UseGuards
} from '@nestjs/common'
import {Reflector} from '@nestjs/core'
import type {User} from '../user/user.js'
import {config} from '../app.config.js'
import {extractCookie} from '../utils/utils.js'
import {AuthService} from './auth.service.js'

const AUTH_TYPE_KEY = 'auth:type'

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly reflector: Reflector
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const type =
      this.reflector.getAllAndOverride<'access' | 'refresh'>(AUTH_TYPE_KEY, [
        context.getHandler(),
        context.getClass()
      ]) ?? 'access'
    const req = context.switchToHttp().getRequest()
    const cookieName =
      type === 'refresh' ? config.cookie.refreshName : config.cookie.accessName
    const token = extractCookie(req.headers?.cookie, cookieName)
    const user = this.authService.getUserFromToken(token, type)
    if (!user.id) {
      throw new UnauthorizedException()
    }
    req.user = user
    return true
  }
}

export const AuthRequired = (type: 'access' | 'refresh' = 'access') =>
  applyDecorators(SetMetadata(AUTH_TYPE_KEY, type), UseGuards(AuthGuard))

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): User =>
    ctx.switchToHttp().getRequest().user
)
