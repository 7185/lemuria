import {Logger} from '@nestjs/common'
import {readFileSync} from 'fs'

const logger = new Logger('utils')

export const getSecretKey = (): string | null => {
  const secretFile = process.env.LEMURIA_SECRET_FILE
  if (secretFile) {
    try {
      return readFileSync(secretFile, 'utf8').trim() || null
    } catch (error) {
      logger.warn(
        `Failed to read secret file ${secretFile}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  return null
}

export const extractCookie = (
  header: string | undefined,
  name: string
): string | null => {
  if (!header) {
    return null
  }
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) {
      continue
    }
    if (part.slice(0, idx).trim() === name) {
      return part.slice(idx + 1).trim() || null
    }
  }
  return null
}
