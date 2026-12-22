import type {
  CredentialSigner,
  CredentialStore,
  Fido2Assertion,
  Fido2Attestation,
  UserActionChallenge
} from '@dfns/sdk'

/**
 * Safari, and every browser on iOS (all are WebKit), opens a passkey only
 * from a click: the click must come right before `navigator.credentials`, and
 * the Dfns SDK first asks its API for a challenge. Without one, WebKit lets a
 * tab open a passkey once, then refuses or never shows it, so the second
 * signature of a visit (signing in to the chat after the Dfns login) stays
 * waiting. There, the passkey is opened from a button of its own; Chrome,
 * Edge and Firefox on a computer open it directly.
 */
export function needsPasskeyClick(
  nav: Pick<Navigator, 'vendor'> | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator
): boolean {
  return nav?.vendor === 'Apple Computer, Inc.'
}

export class PasskeyCancelledError extends Error {
  /** As wallets name a refused signature, so the user is told it was cancelled. */
  readonly code = 'ACTION_REJECTED'

  constructor() {
    super('The passkey was cancelled.')
    this.name = 'PasskeyCancelledError'
  }
}

/** Opening the passkey, waiting for the click that may do it. */
export interface PasskeyRequest {
  /** Called from the click itself: it opens the passkey. */
  confirm: () => void
  cancel: () => void
}

let pending: PasskeyRequest | undefined
const listeners = new Set<() => void>()

function setPending(request: PasskeyRequest | undefined): void {
  pending = request
  listeners.forEach((listener) => listener())
}

export function getPasskeyRequest(): PasskeyRequest | undefined {
  return pending
}

export function subscribePasskeyRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Runs `open` from the next click on the button the app shows for it. A
 * request still waiting is cancelled: only the latest one is shown.
 */
export function waitForPasskeyClick<T>(open: () => Promise<T>): Promise<T> {
  pending?.cancel()
  return new Promise<T>((resolve, reject) => {
    const request: PasskeyRequest = {
      confirm() {
        if (pending !== request) return
        setPending(undefined)
        // Called before anything is awaited, inside the click.
        open().then(resolve, reject)
      },
      cancel() {
        if (pending !== request) return
        setPending(undefined)
        reject(new PasskeyCancelledError())
      }
    }
    setPending(request)
  })
}

/**
 * The Dfns signer, opening the passkey from a click where the browser needs
 * one (see needsPasskeyClick).
 */
export class ClickGatedPasskeySigner
  implements
    CredentialSigner<Fido2Assertion>,
    CredentialStore<Fido2Attestation>
{
  private readonly inner: CredentialSigner<Fido2Assertion> &
    CredentialStore<Fido2Attestation>

  private readonly needsClick: () => boolean

  constructor(
    inner: CredentialSigner<Fido2Assertion> & CredentialStore<Fido2Attestation>,
    needsClick: () => boolean = needsPasskeyClick
  ) {
    this.inner = inner
    this.needsClick = needsClick
  }

  sign(challenge: UserActionChallenge): Promise<Fido2Assertion> {
    return this.needsClick()
      ? waitForPasskeyClick(() => this.inner.sign(challenge))
      : this.inner.sign(challenge)
  }

  create(
    challenge: Parameters<CredentialStore<Fido2Attestation>['create']>[0]
  ): Promise<Fido2Attestation> {
    return this.needsClick()
      ? waitForPasskeyClick(() => this.inner.create(challenge))
      : this.inner.create(challenge)
  }
}
