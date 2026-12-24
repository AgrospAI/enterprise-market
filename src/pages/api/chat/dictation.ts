import { randomUUID, sign } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { DictationTicket } from 'src/@types/Dictation'
import { DictationConfig } from './_config'
import { createDictationAccess } from './_dictationAccess'

/** Long enough to open the WebSocket; the session itself may last longer. */
export const TOKEN_TTL_SECONDS = 60

const checkAccess = createDictationAccess()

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
 * they are said.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<DictationTicket | { error: string }>
) {
  const dictation = await checkAccess(req, res)
  if (!dictation) return

  return res.status(200).json({
    url: dictation.url,
    token: createDictationToken(dictation),
    canRewrite: Boolean(dictation.transcription)
  })
}
