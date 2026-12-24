import type { NextApiRequest, NextApiResponse } from 'next'
import {
  getSiweConfig,
  getVerifiedSiweAddress,
  isTrustedOrigin,
  methodNotAllowed
} from '../siwe/_session'
import { DictationConfig, getChatConfig, getDictationConfig } from './_config'
import { clientAddress, createRateLimiter } from './_rateLimit'

/**
 * Who may chat may dictate: a wallet session, or a visitor without one where
 * the chat lets them search. Gives the configuration, or answers the request
 * itself and gives undefined. Each route keeps its own count of requests.
 */
export function createDictationAccess() {
  let takeRateLimit: ReturnType<typeof createRateLimiter> | undefined

  return async (
    req: NextApiRequest,
    res: NextApiResponse
  ): Promise<DictationConfig | undefined> => {
    if (req.method !== 'POST') {
      methodNotAllowed(res, 'POST')
      return undefined
    }

    res.setHeader('Cache-Control', 'no-store')

    const siwe = getSiweConfig()
    const chat = getChatConfig()
    const dictation = getDictationConfig()
    if (!siwe || !chat || !dictation) {
      res.status(404).json({ error: 'Not found' })
      return undefined
    }
    if (!isTrustedOrigin(req, siwe)) {
      res.status(403).json({ error: 'Forbidden' })
      return undefined
    }

    const address = await getVerifiedSiweAddress(req, siwe)
    if (!address && chat.anonymousRateLimitPerMinute === 0) {
      res.status(401).json({ error: 'No session' })
      return undefined
    }

    takeRateLimit ??= createRateLimiter(dictation.rateLimitPerMinute)
    const { allowed, retryAfterSeconds } = takeRateLimit(
      address ?? `ip:${clientAddress(req)}`
    )
    if (!allowed) {
      res.setHeader('Retry-After', String(retryAfterSeconds))
      res.status(429).json({ error: 'Too many requests' })
      return undefined
    }
    return dictation
  }
}
