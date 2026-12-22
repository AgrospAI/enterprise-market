import { act, fireEvent, render, screen } from '@testing-library/react'
import PasskeyPrompt from './index'
import {
  PasskeyCancelledError,
  waitForPasskeyClick
} from '@utils/wallet/passkeyGate'

describe('@shared/PasskeyPrompt', () => {
  it('shows nothing while no signature waits for a click', () => {
    render(<PasskeyPrompt />)
    expect(
      screen.queryByText('Confirm with your passkey')
    ).not.toBeInTheDocument()
  })

  it('opens the passkey from its button', async () => {
    render(<PasskeyPrompt />)
    const open = jest.fn().mockResolvedValue('signed')

    let signed: Promise<string> | undefined
    act(() => {
      signed = waitForPasskeyClick(open)
    })
    expect(screen.getByText('Confirm with your passkey')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(open).toHaveBeenCalledTimes(1)
    await expect(signed).resolves.toBe('signed')
    expect(
      screen.queryByText('Confirm with your passkey')
    ).not.toBeInTheDocument()
  })

  it('refuses the signature when cancelled', async () => {
    render(<PasskeyPrompt />)
    const open = jest.fn()

    let signed: Promise<unknown> | undefined
    act(() => {
      signed = waitForPasskeyClick(open)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await expect(signed).rejects.toBeInstanceOf(PasskeyCancelledError)
    expect(open).not.toHaveBeenCalled()
  })
})
