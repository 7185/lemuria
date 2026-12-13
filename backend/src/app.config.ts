import {getSecretKey} from './utils/utils.js'

interface AppConfig {
  cache: {
    threshold: number
    timeout: number
  }
  cookie: {
    secure: boolean
    sameSite: 'strict' | 'lax' | 'none'
    accessName: string
    accessExpires: number
    accessPath: string
    refreshName: string
    refreshExpires: number
    refreshPath: string
  }
  proxy: {
    timeout: number
    maxBytes: number
    maxRedirects: number
  }
  positionUpdateTick: number
  heartbeatRate: number
  secret: string
}

const parseBoolEnv = (
  value: string | undefined,
  fallback: boolean
): boolean => {
  if (value == null) {
    return fallback
  }
  return ['1', 'true', 'yes'].includes(value.trim().toLowerCase())
}

export const config: AppConfig = {
  cache: {
    threshold: 5000,
    timeout: 3600
  },
  cookie: {
    secure: parseBoolEnv(process.env.LEMURIA_COOKIE_SECURE, false),
    sameSite: 'strict',
    accessName: 'lemuria_token_access',
    accessExpires: 900,
    accessPath: '/api/v1/',
    refreshName: 'lemuria_token_renew',
    refreshExpires: 2592000,
    refreshPath: '/api/v1/auth/renew'
  },
  proxy: {
    timeout: 10000,
    maxBytes: 10 * 1024 * 1024,
    maxRedirects: 5
  },
  positionUpdateTick: 200,
  heartbeatRate: 60000,
  secret: getSecretKey() ?? '**changeme**'
}
