import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { useRequestNotifications } from '@hooks/useRequestNotifications'
import { useRegistryMutation } from '@hooks/useAccessRequests'
import DismissAll from './DismissAll'

jest.mock('@hooks/useRequestNotifications')
jest.mock('@hooks/useAccessRequests')

const config = {
  chainId: 11155420,
  address: '0x52908400098527886E0F7030069857D2E4169EE7',
  deploymentBlock: 1
}
const mutateAsync = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  ;(useRequestNotifications as jest.Mock).mockReturnValue({ data: {} })
  ;(useRegistryMutation as jest.Mock).mockReturnValue({ mutateAsync })
})

it('only shows the action when there are unread notifications', () => {
  const { rerender } = render(
    <DismissAll
      config={config}
      direction="received"
      requestIds={['1', '51', '2']}
    />
  )
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  ;(useRequestNotifications as jest.Mock).mockReturnValue({ data: { 1: 1 } })
  rerender(
    <DismissAll
      config={config}
      direction="received"
      requestIds={['1', '51', '2']}
    />
  )
  expect(screen.getByRole('button', { name: 'Dismiss all' })).toBeVisible()
})

it('acknowledges every unread revision and prevents duplicate clicks', async () => {
  let finish: () => void
  mutateAsync.mockImplementationOnce(
    () => new Promise<void>((resolve) => (finish = resolve))
  )
  mutateAsync.mockResolvedValueOnce(undefined)
  ;(useRequestNotifications as jest.Mock).mockReturnValue({
    data: { 1: 1, 51: 4 }
  })
  render(
    <DismissAll
      config={config}
      direction="received"
      requestIds={['1', '51', '2']}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss all' }))
  expect(mutateAsync).not.toHaveBeenCalled()
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Dismiss all'
    })
  )
  expect(screen.getByRole('button', { name: 'Dismissing…' })).toBeDisabled()
  expect(mutateAsync).toHaveBeenCalledTimes(1)
  finish()
  await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
  expect(mutateAsync.mock.calls).toEqual([
    [{ action: 'markSeen', args: [1n, 1] }],
    [{ action: 'markSeen', args: [51n, 4] }]
  ])
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
})

it('shows a retryable error and stops when an acknowledgement fails', async () => {
  mutateAsync.mockRejectedValueOnce(new Error('Rejected'))
  ;(useRequestNotifications as jest.Mock).mockReturnValue({
    data: { 1: 1, 2: 2 }
  })
  render(
    <DismissAll
      config={config}
      direction="received"
      requestIds={['1', '51', '2']}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss all' }))
  expect(mutateAsync).not.toHaveBeenCalled()
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Dismiss all'
    })
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not dismiss all notifications. Please try again.'
  )
  expect(mutateAsync).toHaveBeenCalledTimes(1)
  expect(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Dismiss all'
    })
  ).toBeEnabled()
})

it.each(['received', 'sent'] as const)(
  'scopes dismissal to %s table notifications',
  async (direction) => {
    ;(useRequestNotifications as jest.Mock).mockImplementation((scope) => ({
      data: scope === 'received' ? { 1: 1, 2: 2 } : { 51: 4, 52: 5 }
    }))
    mutateAsync.mockResolvedValue(undefined)
    render(
      <DismissAll
        config={config}
        direction={direction}
        requestIds={['1', '51']}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss all' }))
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Dismiss all'
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync).toHaveBeenCalledWith({
      action: 'markSeen',
      args: direction === 'received' ? [1n, 1] : [51n, 4]
    })
  }
)

it('cancels without dismissing notifications', () => {
  ;(useRequestNotifications as jest.Mock).mockReturnValue({ data: { 1: 1 } })
  render(<DismissAll config={config} direction="received" requestIds={['1']} />)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss all' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(mutateAsync).not.toHaveBeenCalled()
})
