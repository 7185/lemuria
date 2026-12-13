import type {ExecutionContext} from '@nestjs/common'
import {UnauthorizedException} from '@nestjs/common'
import {GUARDS_METADATA} from '@nestjs/common/constants.js'
import {Reflector} from '@nestjs/core'
import {config} from '../app.config.js'
import {ProxyController} from '../proxy/proxy.controller.js'
import {User} from '../user/user.js'
import {WorldController} from '../world/world.controller.js'
import {AuthController} from './auth.controller.js'
import {AuthGuard} from './auth.guard.js'
import {AuthService} from './auth.service.js'

const createContext = (
  cookie?: string,
  handler: (...args: any[]) => any = AuthController.prototype.authSession,
  cls: new (...args: any[]) => any = AuthController
) => {
  const req: {headers: {cookie?: string}; user?: User} = {headers: {cookie}}
  const ctx = {
    switchToHttp: () => ({getRequest: () => req}),
    getHandler: () => handler,
    getClass: () => cls
  } as unknown as ExecutionContext
  return {ctx, req}
}

describe(AuthGuard.name, () => {
  const validUser = new User({id: 'u1', name: 'alice'})
  const accessCookie = `${config.cookie.accessName}=valid_access`
  const refreshCookie = `${config.cookie.refreshName}=valid_refresh`
  const mockAuthService = {
    getUserFromToken: vi.fn(
      (token: string | null, type: 'access' | 'refresh') =>
        (type === 'access' && token === 'valid_access') ||
        (type === 'refresh' && token === 'valid_refresh')
          ? validUser
          : new User()
    )
  } as unknown as AuthService

  const guard = new AuthGuard(mockAuthService, new Reflector())

  it('should reject access routes without a valid access cookie', () => {
    expect(() => guard.canActivate(createContext().ctx)).toThrow(
      UnauthorizedException
    )
    expect(() => guard.canActivate(createContext(refreshCookie).ctx)).toThrow(
      UnauthorizedException
    )
  })

  it('should allow access routes with a valid access cookie and attach req.user', () => {
    const {ctx, req} = createContext(accessCookie)
    expect(guard.canActivate(ctx)).toBe(true)
    expect(req.user).toBe(validUser)
  })

  it('should reject refresh routes without a valid refresh cookie', () => {
    expect(() =>
      guard.canActivate(
        createContext(undefined, AuthController.prototype.authRenew).ctx
      )
    ).toThrow(UnauthorizedException)
    expect(() =>
      guard.canActivate(
        createContext(accessCookie, AuthController.prototype.authRenew).ctx
      )
    ).toThrow(UnauthorizedException)
  })

  it('should allow refresh routes with a valid refresh cookie and attach req.user', () => {
    const {ctx, req} = createContext(
      refreshCookie,
      AuthController.prototype.authRenew
    )
    expect(guard.canActivate(ctx)).toBe(true)
    expect(req.user).toBe(validUser)
  })

  it('should be applied to protected controllers and routes', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, ProxyController)).toContain(
      AuthGuard
    )
    expect(Reflect.getMetadata(GUARDS_METADATA, WorldController)).toContain(
      AuthGuard
    )
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.authSession)
    ).toContain(AuthGuard)
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.authRenew)
    ).toContain(AuthGuard)
  })
})
