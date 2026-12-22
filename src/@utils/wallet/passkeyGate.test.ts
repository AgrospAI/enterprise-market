import type { Fido2Assertion, UserActionChallenge } from '@dfns/sdk'
import {
  ClickGatedPasskeySigner,
  PasskeyCancelledError,
  getPasskeyRequest,
  needsPasskeyClick,
  subscribePasskeyRequest
} from './passkeyGate'

const challenge = { challenge: 'c' } as unknown as UserActionChallenge
const assertion = { kind: 'Fido2' } as unknown as Fido2Assertion

function innerSigner() {
  return {
    sign: jest.fn().mockResolvedValue(assertion),
    create: jest.fn()
  }
}

describe('needsPasskeyClick', () => {
  it('is true for WebKit: Safari, and every browser on iOS', () => {
    expect(needsPasskeyClick({ vendor: 'Apple Computer, Inc.' })).toBe(true)
  })

  it('is false for Chrome, Edge and Firefox on a computer', () => {
    expect(needsPasskeyClick({ vendor: 'Google Inc.' })).toBe(false)
    expect(needsPasskeyClick({ vendor: '' })).toBe(false)
  })
})

describe('ClickGatedPasskeySigner', () => {
  afterEach(() => getPasskeyRequest()?.cancel())

  it('opens the passkey directly where no click is needed', async () => {
    const inner = innerSigner()
    const signer = new ClickGatedPasskeySigner(inner, () => false)

    await expect(signer.sign(challenge)).resolves.toBe(assertion)
    expect(getPasskeyRequest()).toBeUndefined()
  })

  it('opens the passkey only from the click, in that same call', async () => {
    const inner = innerSigner()
    const signer = new ClickGatedPasskeySigner(inner, () => true)
    const listener = jest.fn()
    const unsubscribe = subscribePasskeyRequest(listener)

    const signed = signer.sign(challenge)
    expect(inner.sign).not.toHaveBeenCalled()
    expect(listener).toHaveBeenCalledTimes(1)

    getPasskeyRequest()?.confirm()
    // Synchronously, so the browser still sees the click.
    expect(inner.sign).toHaveBeenCalledWith(challenge)
    expect(getPasskeyRequest()).toBeUndefined()
    await expect(signed).resolves.toBe(assertion)
    unsubscribe()
  })

  it('refuses the signature when the user cancels', async () => {
    const inner = innerSigner()
    const signer = new ClickGatedPasskeySigner(inner, () => true)

    const signed = signer.sign(challenge)
    getPasskeyRequest()?.cancel()

    await expect(signed).rejects.toBeInstanceOf(PasskeyCancelledError)
    expect(inner.sign).not.toHaveBeenCalled()
  })

  it('keeps only the latest request', async () => {
    const inner = innerSigner()
    const signer = new ClickGatedPasskeySigner(inner, () => true)

    const first = signer.sign(challenge)
    const second = signer.sign(challenge)
    await expect(first).rejects.toBeInstanceOf(PasskeyCancelledError)

    getPasskeyRequest()?.confirm()
    await expect(second).resolves.toBe(assertion)
    expect(inner.sign).toHaveBeenCalledTimes(1)
  })
})
