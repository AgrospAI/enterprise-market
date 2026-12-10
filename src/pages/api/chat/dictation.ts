import { randomUUID, sign } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { DictationTicket } from 'src/@types/Dictation'
import {
  getSiweConfig,
  getVerifiedSiweAddress,
  isTrustedOrigin,
  methodNotAllowed
} from '../siwe/_session'
import { DictationConfig, getChatConfig, getDictationConfig } from './_config'
import { clientAddress, createRateLimiter } from './_rateLimit'

/** Long enough to open the WebSocket; the session itself may last longer. */
export const TOKEN_TTL_SECONDS = 60

let takeRateLimit: ReturnType<typeof createRateLimiter> | undefined

function base64url(data: Buffer | string): string {
  return Buffer.from(data).toString('base64url')
}

/** `base64url(claims).base64url(Ed25519 signature)`, as the service checks it. */
export function createDictationToken(
  config: Pick<DictationConfig, 'signingKey' | 'audience'>,
  now = Date.now()
): string {
  const body = base64url(
    JSON.stringify({
      aud: config.audience,
      exp: Math.floor(now / 1000) + TOKEN_TTL_SECONDS,
      jti: randomUUID()
    })
  )
  return `${body}.${base64url(
    sign(null, Buffer.from(body), config.signingKey)
  )}`
}

/**
 * A pass to the streaming speech-to-text service for the chat's microphone:
 * the browser streams its audio there directly and gets the words back as
 * they are said. Who may chat may dictate: a wallet session, or a visitor
 * without one where the chat lets them search.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<DictationTicket | { error: string }>
) {
  if (req.method !== 'POST') return methodNotAllowed(res, 'POST')

  res.setHeader('Cache-Control', 'no-store')

  const siwe = getSiweConfig()
  const chat = getChatConfig()
  const dictation = getDictationConfig()
  if (!siwe || !chat || !dictation) {
    return res.status(404).json({ error: 'Not found' })
  }
  if (!isTrustedOrigin(req, siwe)) {
    return res.status(403).json({ error: 'Forbidden' })
  }

  const address = await getVerifiedSiweAddress(req, siwe)
  if (!address && chat.anonymousRateLimitPerMinute === 0) {
    return res.status(401).json({ error: 'No session' })
  }

  const { allowed, retryAfterSeconds } = (takeRateLimit ??= createRateLimiter(
    dictation.rateLimitPerMinute
  ))(address ?? `ip:${clientAddress(req)}`)
  if (!allowed) {
    res.setHeader('Retry-After', String(retryAfterSeconds))
    return res.status(429).json({ error: 'Too many requests' })
  }

  return res
    .status(200)
    .json({ url: dictation.url, token: createDictationToken(dictation) })
}
