import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRouter } from 'next/router'
import { useAccount, useSwitchChain } from 'wagmi'
import { MIN_FINISHING_MS } from '@hooks/useDictation'
import { useSiweSession } from '@hooks/useSiweSession'
import { ChatPanelProvider, useChatPanel } from '@context/ChatPanel'
import Chat, { ContextMeter, SIGN_IN_FOR_MORE, suggestionsFor } from '.'
import { homeSuggestions } from './suggestions'
import AssistantButton, { INTRO_SEEN_KEY } from './AssistantButton'
import { ANONYMOUS_CHAT, CHAT_HISTORY_TTL_MS } from '@utils/chatHistory'
import {
  computeIntent,
  jobResultAttachment
} from '../../../.jest/__fixtures__/chatIntents'
import { preparedAction } from 'src/@types/ChatIntent'

jest.mock('wagmi', () => ({
  useAccount: jest.fn(),
  useSwitchChain: jest.fn()
}))
jest.mock('@hooks/useSiweSession', () => ({
  useSiweSession: jest.fn()
}))
jest.mock('@oceanprotocol/lib', () => ({
  LoggerInstance: { error: jest.fn() }
}))
// A card that starts and finishes its action on request, without a wallet.
jest.mock('./IntentCard', () => ({
  __esModule: true,
  default: ({
    onRunningChange,
    onAskAboutResults,
    canAsk
  }: {
    onRunningChange?: (running: boolean) => void
    onAskAboutResults?: (attachment: unknown, reports: unknown) => void
    canAsk?: boolean
  }) => (
    <div>
      <button
        type="button"
        disabled={!canAsk}
        onClick={() =>
          onAskAboutResults?.(
            jest
              .requireActual('../../../.jest/__fixtures__/chatIntents')
              .jobResultAttachment(),
            [{ name: 'report.html', url: 'blob:report' }]
          )
        }
      >
        Results
      </button>
      <button type="button" onClick={() => onRunningChange?.(true)}>
        Pay
      </button>
      <button type="button" onClick={() => onRunningChange?.(false)}>
        Paid
      </button>
    </div>
  )
}))
jest.mock('@utils/markdown', () => ({
  markdownToChatHtml: (text: string) => `<p>${text}</p>`,
  markdownToHtml: (text: string) => `<p>${text}</p>`
}))

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const STORAGE_KEY = `chat:${ADDRESS.toLowerCase()}`
const signIn = jest.fn()
const signOut = jest.fn()
const markSignedOut = jest.fn()
const switchChain = jest.fn()
const fetchMock = jest.fn()

function setSession(overrides = {}) {
  jest.mocked(useSiweSession).mockReturnValue({
    status: 'signedOut',
    sessionAddress: undefined,
    requiredChainId: 11155420,
    transcription: false,
    anonymousSearch: false,
    isOnRequiredChain: true,
    isSessionChecked: true,
    canSign: true,
    error: undefined,
    signIn,
    signOut,
    markSignedOut,
    ...overrides
  })
}

function streamResponse(lines: unknown[]) {
  const bytes = new TextEncoder().encode(
    lines.map((line) => `${JSON.stringify(line)}\n`).join('')
  )
  let sent = false
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true, value: undefined }
          sent = true
          return { done: false, value: bytes }
        }
      })
    }
  }
}

/** A response whose lines arrive when the test pushes them. */
function controlledStream() {
  const encoder = new TextEncoder()
  const queue: Array<(chunk: { done: boolean; value?: Uint8Array }) => void> =
    []
  const pending: Array<{ done: boolean; value?: Uint8Array }> = []
  const deliver = (chunk: { done: boolean; value?: Uint8Array }) => {
    const reader = queue.shift()
    if (reader) reader(chunk)
    else pending.push(chunk)
  }
  return {
    response: {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: () =>
            new Promise((resolve) => {
              const chunk = pending.shift()
              if (chunk) resolve(chunk)
              else queue.push(resolve)
            })
        })
      }
    },
    push: (line: unknown) =>
      deliver({
        done: false,
        value: encoder.encode(`${JSON.stringify(line)}\n`)
      }),
    end: () => deliver({ done: true })
  }
}

/** Makes the conversation look scrolled up, as jsdom has no layout. */
function scrollUp(list: HTMLElement) {
  Object.defineProperty(list, 'scrollHeight', {
    configurable: true,
    value: 1000
  })
  Object.defineProperty(list, 'clientHeight', {
    configurable: true,
    value: 300
  })
  Object.defineProperty(list, 'scrollTop', { configurable: true, value: 100 })
  fireEvent.scroll(list)
}

/** The panel and the header button that opens it, as the app renders them. */
function renderChat() {
  return render(
    <ChatPanelProvider>
      <AssistantButton />
      <Chat />
    </ChatPanelProvider>
  )
}

function setPath(pathname: string, query = {}) {
  jest.mocked(useRouter).mockImplementation(() => ({ pathname, query } as any))
}

function openPanel() {
  fireEvent.click(screen.getByRole('button', { name: 'AI Assistant' }))
}

function sendMessage(text: string) {
  fireEvent.change(screen.getByLabelText('Message'), {
    target: { value: text }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

describe('Chat', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.localStorage.clear()
    global.fetch = fetchMock
    window.HTMLElement.prototype.scrollIntoView = jest.fn()
    jest.mocked(useAccount).mockReturnValue({ isConnected: true } as any)
    jest
      .mocked(useSwitchChain)
      .mockReturnValue({ switchChain, isPending: false } as any)
    setSession()
    setPath('/')
  })

  it('renders nothing without a connected wallet', () => {
    jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
    const { container } = renderChat()
    expect(container).toHaveTextContent('')
    expect(
      screen.queryByLabelText('AgrospAI Assistant')
    ).not.toBeInTheDocument()
  })

  it.each(['loading', 'disabled'])('renders nothing when %s', (status) => {
    setSession({ status })
    const { container } = renderChat()
    expect(container).toHaveTextContent('')
    expect(
      screen.queryByLabelText('AgrospAI Assistant')
    ).not.toBeInTheDocument()
  })

  it('asks to sign in before offering the conversation', () => {
    renderChat()
    openPanel()

    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(signIn).toHaveBeenCalled()
  })

  it('asks to switch to the required network first', () => {
    setSession({ isOnRequiredChain: false })
    renderChat()
    openPanel()

    expect(
      screen.queryByRole('button', { name: 'Sign in' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Switch network' }))
    expect(switchChain).toHaveBeenCalledWith({ chainId: 11155420 })
  })

  describe('signed in', () => {
    beforeEach(() => {
      setSession({ status: 'signedIn', sessionAddress: ADDRESS })
    })

    it('sends only role and content, and shows the answer', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'tool', name: 'search_assets', status: 'running' },
          { type: 'text', delta: 'Hello ' },
          { type: 'text', delta: 'there' },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()
      sendMessage('find wine data')

      expect(await screen.findByText('Hello there')).toBeInTheDocument()
      expect(screen.getByText('find wine data')).toBeInTheDocument()
      const [path, init] = fetchMock.mock.calls[0]
      expect(path).toBe('/api/chat')
      expect(JSON.parse(init.body)).toEqual({
        conversationId: expect.any(String),
        messages: [{ role: 'user', content: 'find wine data' }]
      })
    })

    it('shows narration and tools as steps, apart from the answer', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'text', delta: 'Let me look.' },
          { type: 'narration' },
          { type: 'tool', name: 'search_assets', status: 'running' },
          { type: 'tool', name: 'search_assets', status: 'done' },
          { type: 'tool', name: 'get_asset', status: 'running' },
          { type: 'tool', name: 'get_asset', status: 'done' },
          { type: 'text', delta: 'One dataset.' },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()
      sendMessage('wine?')

      const answer = await screen.findByText('One dataset.')
      expect(answer).not.toHaveTextContent(/Let me look/)
      expect(screen.getByText('Checked the market (2)')).toBeInTheDocument()
      const steps = screen.getByRole('group')
      expect(steps).toHaveTextContent('Let me look.')
      expect(steps).toHaveTextContent('Searched the catalogue')
      expect(steps).toHaveTextContent('Read the details of an asset')
    })

    it('never sends steps back to the server', async () => {
      window.localStorage.setItem(
        `chat:${ADDRESS.toLowerCase()}`,
        JSON.stringify([
          { role: 'user', content: 'first' },
          {
            role: 'assistant',
            content: 'answer',
            steps: [{ type: 'note', text: 'private note' }]
          }
        ])
      )
      fetchMock.mockResolvedValue(
        streamResponse([{ type: 'text', delta: 'ok' }, { type: 'done' }])
      )
      renderChat()
      openPanel()
      sendMessage('second')
      await screen.findByText('ok')

      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
        conversationId: expect.any(String),
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'answer' },
          { role: 'user', content: 'second' }
        ]
      })
    })

    it('leaves no empty answer behind when the stream fails', async () => {
      fetchMock.mockResolvedValueOnce(
        streamResponse([
          { type: 'tool', name: 'search_assets', status: 'running' },
          { type: 'error', message: 'The assistant is unavailable.' },
          { type: 'done' }
        ])
      )
      fetchMock.mockResolvedValueOnce(
        streamResponse([{ type: 'text', delta: 'ok' }, { type: 'done' }])
      )
      renderChat()
      openPanel()
      sendMessage('first')
      await screen.findByText('The assistant is unavailable.')
      await screen.findByRole('button', { name: 'Send' })
      sendMessage('second')
      await screen.findByText('ok')

      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
        conversationId: expect.any(String),
        messages: [
          { role: 'user', content: 'first' },
          { role: 'user', content: 'second' }
        ]
      })
      // One conversation: both requests name the same one.
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).conversationId).toBe(
        JSON.parse(fetchMock.mock.calls[0][1].body).conversationId
      )
    })

    it('marks the messages the assistant no longer reads', async () => {
      window.localStorage.setItem(
        `chat:${ADDRESS.toLowerCase()}`,
        JSON.stringify(
          Array.from({ length: 8 }, (_, i) => ({
            role: i % 2 ? 'assistant' : 'user',
            content: `message ${i} `.padEnd(8000, '.')
          }))
        )
      )
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'text', delta: 'ok' },
          {
            type: 'usage',
            usage: { promptTokens: 18_000, completionTokens: 10 }
          },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()

      expect(
        screen.getByText('The assistant no longer reads the messages above.')
      ).toBeInTheDocument()
      expect(screen.getByTestId('context-meter')).toHaveAccessibleName(
        expect.stringContaining('Memory full')
      )

      sendMessage('and now?')
      await screen.findByText('ok')
      const { messages } = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(messages.at(-1).content).toBe('and now?')
      expect(messages[0].content).toMatch(/^message 3 /)
      expect(screen.getByTestId('context-meter')).toHaveAccessibleName(
        expect.stringContaining('Last answer: 18k tokens.')
      )
    })

    it('saves the conversation per wallet and restores it', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([{ type: 'text', delta: 'Saved' }, { type: 'done' }])
      )
      const { unmount } = renderChat()
      openPanel()
      sendMessage('hi')
      await screen.findByText('Saved')
      await waitFor(() =>
        expect(
          window.localStorage.getItem(`chat:${ADDRESS.toLowerCase()}`)
        ).toContain('Saved')
      )
      unmount()

      renderChat()
      openPanel()
      expect(screen.getByText('Saved')).toBeInTheDocument()
    })

    it('lets the user scroll up while the answer is written', async () => {
      const stream = controlledStream()
      fetchMock.mockResolvedValue(stream.response)
      renderChat()
      openPanel()
      sendMessage('hi')
      stream.push({ type: 'text', delta: 'First part. ' })
      await screen.findByText(/First part/)
      const scrolls = jest.mocked(window.HTMLElement.prototype.scrollIntoView)

      scrollUp(screen.getByRole('log'))
      scrolls.mockClear()
      stream.push({ type: 'text', delta: 'Second part.' })
      await screen.findByText(/Second part/)
      expect(scrolls).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Follow the answer' }))
      expect(scrolls).toHaveBeenCalled()
      expect(
        screen.queryByRole('button', { name: 'Follow the answer' })
      ).not.toBeInTheDocument()

      scrolls.mockClear()
      stream.push({ type: 'text', delta: ' Third part.' })
      await screen.findByText(/Third part/)
      expect(scrolls).toHaveBeenCalled()
      stream.end()
    })

    it('deletes the conversation, and can undo it until a new message', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([{ type: 'text', delta: 'Gone' }, { type: 'done' }])
      )
      renderChat()
      openPanel()
      sendMessage('hi')
      await screen.findByText('Gone')
      await screen.findByRole('button', { name: 'Send' })

      fireEvent.click(screen.getByRole('button', { name: 'New chat' }))

      expect(screen.queryByText('Gone')).not.toBeInTheDocument()
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
      expect(screen.getByText('Conversation deleted.')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      expect(screen.getByText('Gone')).toBeInTheDocument()
      expect(window.localStorage.getItem(STORAGE_KEY)).toContain('Gone')

      fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
      sendMessage('something else')
      expect(
        screen.queryByRole('button', { name: 'Undo' })
      ).not.toBeInTheDocument()
    })

    it('puts aside a conversation left too long ago, and can continue it', () => {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          updatedAt: Date.now() - CHAT_HISTORY_TTL_MS - 60_000,
          messages: [{ role: 'user', content: 'old question' }]
        })
      )
      renderChat()
      openPanel()

      expect(screen.queryByText('old question')).not.toBeInTheDocument()
      expect(
        screen.getByText(/Your last conversation is from/)
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', {
          name: 'Find datasets about soil or crops'
        })
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Continue it' }))
      expect(screen.getByText('old question')).toBeInTheDocument()
    })

    it('keeps the conversation while a card is paying', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'text', delta: 'Review the card.' },
          { type: 'intent', intent: computeIntent() },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()
      sendMessage('run it')
      await screen.findByText('Review the card.')
      await screen.findByRole('button', { name: 'Send' })
      const newChat = screen.getByRole('button', { name: 'New chat' })

      fireEvent.click(screen.getByRole('button', { name: 'Pay' }))
      expect(newChat).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'More options' }))
      expect(
        screen.getByRole('menuitem', {
          name: 'Sign out and delete conversation'
        })
      ).toBeDisabled()

      fireEvent.click(screen.getByRole('button', { name: 'Paid' }))
      expect(newChat).toBeEnabled()
    })

    it('asks about the results of a job with them attached', async () => {
      fetchMock
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'text', delta: 'Review the card.' },
            { type: 'intent', intent: computeIntent() },
            { type: 'done' }
          ])
        )
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'text', delta: 'It has 1599 rows.' },
            { type: 'done' }
          ])
        )
      renderChat()
      openPanel()
      sendMessage('run it')
      await screen.findByText('Review the card.')
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Results' })).toBeEnabled()
      )

      fireEvent.click(screen.getByRole('button', { name: 'Results' }))
      expect(await screen.findByText('It has 1599 rows.')).toBeInTheDocument()
      expect(
        screen.getByText(
          /^Results of Enhanced Exploratory Data Analysis on Red Wine Dataset/
        )
      ).toBeInTheDocument()
      expect(
        screen.getByRole('link', { name: 'Open report.html' })
      ).toHaveAttribute('href', 'blob:report')
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages).toEqual([
        { role: 'user', content: 'run it' },
        {
          role: 'assistant',
          content: 'Review the card.',
          prepared: [preparedAction(computeIntent())]
        },
        {
          role: 'user',
          content: 'What do the results of this job show?',
          attachment: jobResultAttachment()
        }
      ])
    })

    it('shares the location only when the user presses the button, and asks again', async () => {
      const position = {
        coords: { latitude: 41.6176, longitude: 0.62, accuracy: 8 },
        timestamp: Date.now()
      }
      const getCurrentPosition = jest.fn((ok: PositionCallback) =>
        ok(position as GeolocationPosition)
      )
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition }
      })
      fetchMock
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'tool', name: 'get_user_location', status: 'running' },
            { type: 'tool', name: 'get_user_location', status: 'done' },
            { type: 'locationRequest', purpose: 'Para tu parcela' },
            { type: 'text', delta: 'Share your location to go on.' },
            { type: 'done' }
          ])
        )
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'text', delta: 'Your parcel is ready.' },
            { type: 'done' }
          ])
        )
      renderChat()
      openPanel()
      sendMessage('NDVI of the parcel where I am')

      await screen.findByText('Share your location to go on.')
      expect(screen.getByText('Para tu parcela')).toBeInTheDocument()
      expect(getCurrentPosition).not.toHaveBeenCalled()
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty(
        'location'
      )

      fireEvent.click(screen.getByRole('button', { name: 'Share my location' }))
      expect(
        await screen.findByText('Your parcel is ready.')
      ).toBeInTheDocument()
      expect(getCurrentPosition).toHaveBeenCalledTimes(1)
      const body = JSON.parse(fetchMock.mock.calls[1][1].body)
      // The answer that asked is replaced by the one with the location.
      expect(body.messages).toEqual([
        { role: 'user', content: 'NDVI of the parcel where I am' }
      ])
      expect(body.location).toEqual({
        latitude: 41.6176,
        longitude: 0.62,
        accuracy: 8,
        timestamp: position.timestamp
      })
      expect(
        screen.queryByRole('button', { name: 'Share my location' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText('Share your location to go on.')
      ).not.toBeInTheDocument()
    })

    it('says so when the browser refuses the location', async () => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (
            _ok: PositionCallback,
            fail: PositionErrorCallback
          ) =>
            fail({
              code: 1,
              PERMISSION_DENIED: 1,
              POSITION_UNAVAILABLE: 2,
              TIMEOUT: 3
            } as GeolocationPositionError)
        }
      })
      fetchMock.mockResolvedValueOnce(
        streamResponse([
          { type: 'locationRequest' },
          { type: 'text', delta: 'Share your location to go on.' },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()
      sendMessage('NDVI here')
      await screen.findByText('Share your location to go on.')

      fireEvent.click(screen.getByRole('button', { name: 'Share my location' }))
      expect(
        await screen.findByText(/Location access is blocked for this site/)
      ).toBeInTheDocument()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('recommends the phone when the location is too rough', async () => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) =>
            ok({
              coords: { latitude: 40.4, longitude: -3.7, accuracy: 25_000 },
              timestamp: Date.now()
            } as GeolocationPosition)
        }
      })
      fetchMock.mockResolvedValueOnce(
        streamResponse([
          { type: 'locationRequest' },
          { type: 'text', delta: 'Share your location to go on.' },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()
      sendMessage('NDVI here')
      await screen.findByText('Share your location to go on.')

      fireEvent.click(screen.getByRole('button', { name: 'Share my location' }))
      expect(
        await screen.findByText(
          /approximate, within 25 km,.*Open the chat on your phone in the field/
        )
      ).toBeInTheDocument()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('leaves the conversation when the server says the session ended', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 401, body: null })
      renderChat()
      openPanel()
      sendMessage('hi')

      await waitFor(() => expect(markSignedOut).toHaveBeenCalled())
    })

    it('explains the rate limit', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 429, body: null })
      renderChat()
      openPanel()
      sendMessage('hi')

      expect(
        await screen.findByText('Too many messages. Please wait a moment.')
      ).toBeInTheDocument()
    })

    it('shows errors from the stream', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'error', message: 'The assistant is unavailable.' },
          { type: 'done' }
        ])
      )
      renderChat()
      openPanel()
      sendMessage('hi')

      expect(
        await screen.findByText('The assistant is unavailable.')
      ).toBeInTheDocument()
    })

    it('signs out and deletes the conversation on request', () => {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([{ role: 'user', content: 'private question' }])
      )
      renderChat()
      openPanel()
      expect(screen.getByText('private question')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'More options' }))
      fireEvent.click(
        screen.getByRole('menuitem', {
          name: 'Sign out and delete conversation'
        })
      )
      expect(signOut).toHaveBeenCalled()
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('starts with suggestions for the page, and sends the one picked', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([{ type: 'text', delta: 'Soil data' }, { type: 'done' }])
      )
      renderChat()
      openPanel()
      expect(screen.getByRole('button', { name: 'New chat' })).toBeDisabled()

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Find datasets about soil or crops'
        })
      )

      expect(await screen.findByText('Soil data')).toBeInTheDocument()
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
        conversationId: expect.any(String),
        messages: [
          { role: 'user', content: 'Find datasets about soil or crops' }
        ]
      })
    })
  })

  describe('dictation', () => {
    let processor: { onaudioprocess?: (event: unknown) => void } | undefined
    const stopTrack = jest.fn()
    const getUserMedia = jest.fn()

    class FakeAudioContext {
      sampleRate = 16_000
      state = 'running'
      destination = {}
      createMediaStreamSource() {
        return { connect: jest.fn() }
      }

      // No audioWorklet: the fallback, which jsdom can run.
      createScriptProcessor() {
        processor = { connect: jest.fn() } as typeof processor
        return processor
      }

      close() {
        return Promise.resolve()
      }
    }

    const RealWebSocket = window.WebSocket

    /** The streaming service's side of the connection. */
    class FakeSocket {
      static readonly OPEN = 1
      static last: FakeSocket | undefined
      readyState = 0
      binaryType = 'blob'
      sent: unknown[] = []
      onopen: (() => void) | null = null
      onmessage: ((message: { data: unknown }) => void) | null = null
      onclose: (() => void) | null = null

      constructor(public url: string) {
        FakeSocket.last = this
        setTimeout(() => {
          this.readyState = 1
          this.onopen?.()
        })
      }

      get isOpen() {
        return this.readyState === 1
      }

      send(data: unknown) {
        this.sent.push(data)
      }

      close() {
        this.readyState = 3
      }

      /** Samples of audio sent so far. */
      audio() {
        return this.sent
          .filter((data): data is Int16Array => data instanceof Int16Array)
          .reduce((total, pcm) => total + pcm.length, 0)
      }

      emit(event: object) {
        act(() => this.onmessage?.({ data: JSON.stringify(event) }))
      }
    }

    /** `seconds` of loud audio, as the microphone gives it. */
    function speak(seconds: number) {
      for (let i = 0; i < (seconds * 16_000) / 2048; i++) {
        processor?.onaudioprocess?.({
          inputBuffer: {
            getChannelData: () => new Float32Array(2048).fill(0.2)
          }
        })
      }
    }

    beforeEach(() => {
      setSession({
        status: 'signedIn',
        sessionAddress: ADDRESS,
        transcription: true
      })
      processor = undefined
      getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] })
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia }
      })
      ;(window as any).AudioContext = FakeAudioContext
      FakeSocket.last = undefined
      ;(window as any).WebSocket = FakeSocket
    })

    afterEach(() => {
      delete (navigator as any).mediaDevices
      delete (window as any).AudioContext
      ;(window as any).WebSocket = RealWebSocket
    })

    it('has no microphone without speech-to-text', () => {
      setSession({ status: 'signedIn', sessionAddress: ADDRESS })
      renderChat()
      openPanel()
      expect(screen.getByLabelText('Message')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Dictate' })
      ).not.toBeInTheDocument()
    })

    it('writes what is said into the box as it is said', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ url: 'wss://asr.test/v1/listen', token: 'pass' })
      })
      renderChat()
      openPanel()
      const input = screen.getByLabelText('Message') as HTMLTextAreaElement
      fireEvent.change(input, { target: { value: 'Please:' } })

      fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
      await waitFor(() => expect(FakeSocket.last?.isOpen).toBe(true))
      const socket = FakeSocket.last!
      expect(fetchMock).toHaveBeenCalledWith('/api/chat/dictation', {
        method: 'POST'
      })
      expect(socket.url).toBe('wss://asr.test/v1/listen')
      expect(JSON.parse(socket.sent[0] as string)).toEqual({
        type: 'start',
        token: 'pass'
      })

      // Said while connecting: kept, and sent once the service is ready.
      speak(0.5)
      expect(socket.audio()).toBe(0)
      socket.emit({ type: 'ready', sample_rate: 16_000 })
      expect(socket.audio()).toBe(8192)
      const stop = await screen.findByRole('button', {
        name: 'Stop dictating'
      })
      expect(input).toHaveAttribute('readonly')
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

      speak(0.25)
      expect(socket.audio()).toBe(8192 + 4096)
      socket.emit({ type: 'partial', id: 1, text: 'Find olive' })
      expect(input.value).toBe('Please: Find olive')
      socket.emit({ type: 'final', id: 1, text: 'Find olive oil data.' })
      socket.emit({ type: 'partial', id: 2, text: 'Show' })
      expect(input.value).toBe('Please: Find olive oil data. Show')

      fireEvent.click(stop)
      expect(stopTrack).toHaveBeenCalled()
      expect(JSON.parse(socket.sent.at(-1) as string)).toEqual({
        type: 'stop'
      })
      speak(0.25)
      expect(socket.audio()).toBe(8192 + 4096)
      socket.emit({ type: 'final', id: 2, text: 'Show the open ones.' })
      socket.emit({ type: 'done', reason: 'stop' })
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled()
      )
      expect(input.value).toBe(
        'Please: Find olive oil data. Show the open ones.'
      )
      expect(input).not.toHaveAttribute('readonly')
      expect(socket.isOpen).toBe(false)
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    })

    /** Dictates two utterances and stops; `rewrite` answers the final pass. */
    async function dictateAndStop(rewrite: () => Promise<unknown>) {
      fetchMock.mockImplementation((url: string) =>
        url === '/api/chat/transcribe'
          ? rewrite()
          : Promise.resolve({
              ok: true,
              status: 200,
              json: async () => ({
                url: 'wss://asr.test/v1/listen',
                token: 'pass',
                canRewrite: true
              })
            })
      )
      renderChat()
      openPanel()
      const input = screen.getByLabelText('Message') as HTMLTextAreaElement
      fireEvent.change(input, { target: { value: 'Please:' } })
      fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
      await waitFor(() => expect(FakeSocket.last?.isOpen).toBe(true))
      const socket = FakeSocket.last!
      speak(0.5)
      socket.emit({ type: 'ready', sample_rate: 16_000 })
      speak(0.25)
      return { input, socket }
    }

    const rewrites = () =>
      fetchMock.mock.calls.filter(([url]) => url === '/api/chat/transcribe')

    it('rewrites all of it from the whole recording once stopped', async () => {
      let answer: (response: unknown) => void = () => undefined
      const { input, socket } = await dictateAndStop(
        () => new Promise((resolve) => (answer = resolve))
      )
      socket.emit({ type: 'final', id: 1, text: 'Find all of oil.' })
      fireEvent.click(
        await screen.findByRole('button', { name: 'Stop dictating' })
      )
      socket.emit({ type: 'final', id: 2, text: 'Data.' })
      expect(rewrites()).toHaveLength(0)
      socket.emit({ type: 'done', reason: 'stop' })

      // Said before and after connecting, as 16-bit samples.
      expect(rewrites()).toHaveLength(1)
      expect(rewrites()[0][1].body.size).toBe((8192 + 4096) * 2)
      // The streamed text stays, locked, until the new one replaces it.
      expect(input.value).toBe('Please: Find all of oil. Data.')
      expect(input).toHaveAttribute('readonly')
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
      expect(
        screen.getByRole('button', { name: 'Writing out what you said…' })
      ).toBeDisabled()

      await act(async () =>
        answer({
          ok: true,
          status: 200,
          json: async () => ({ text: 'Find olive oil data.' })
        })
      )
      await waitFor(() =>
        expect(input.value).toBe('Please: Find olive oil data.')
      )
      expect(input).not.toHaveAttribute('readonly')
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    })

    it('rewrites it too when the service ends a long dictation', async () => {
      const { input, socket } = await dictateAndStop(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ text: 'Find olive oil data.' })
      }))
      socket.emit({ type: 'final', id: 1, text: 'Find all of oil.' })
      socket.emit({ type: 'done', reason: 'limit' })
      await waitFor(() =>
        expect(input.value).toBe('Please: Find olive oil data.')
      )
      expect(stopTrack).toHaveBeenCalled()
      expect(rewrites()).toHaveLength(1)
    })

    it('shows the loading state long enough not to flicker', async () => {
      const { input, socket } = await dictateAndStop(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ text: 'Find olive oil data.' })
      }))
      socket.emit({ type: 'final', id: 1, text: 'Find all of oil.' })
      const stop = await screen.findByRole('button', { name: 'Stop dictating' })
      const stoppedAt = performance.now()
      fireEvent.click(stop)
      socket.emit({ type: 'done', reason: 'stop' })
      // Answered at once: the old text and the loading state stay a moment.
      await act(async () => undefined)
      expect(rewrites()).toHaveLength(1)
      expect(input.value).toBe('Please: Find all of oil.')
      expect(input).toHaveAttribute('aria-busy', 'true')
      await waitFor(() =>
        expect(input.value).toBe('Please: Find olive oil data.')
      )
      // Timers may fire a little early.
      expect(performance.now() - stoppedAt).toBeGreaterThan(
        MIN_FINISHING_MS - 10
      )
      expect(input).not.toHaveAttribute('aria-busy')
    })

    it('keeps what was streamed when it cannot be rewritten', async () => {
      const { input, socket } = await dictateAndStop(async () => ({
        ok: false,
        status: 502
      }))
      socket.emit({ type: 'final', id: 1, text: 'Find olive oil.' })
      socket.emit({ type: 'done', reason: 'stop' })
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled()
      )
      expect(rewrites()).toHaveLength(1)
      expect(input.value).toBe('Please: Find olive oil.')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('does not transcribe a recording without words', async () => {
      const { input, socket } = await dictateAndStop(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ text: 'Thank you.' })
      }))
      socket.emit({ type: 'done', reason: 'stop' })
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled()
      )
      expect(rewrites()).toHaveLength(0)
      expect(input.value).toBe('Please:')
    })

    it('says so when the service refuses', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ url: 'wss://asr.test/v1/listen', token: 'pass' })
      })
      renderChat()
      openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
      await waitFor(() => expect(FakeSocket.last?.isOpen).toBe(true))
      FakeSocket.last!.emit({ type: 'error', code: 'busy' })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Dictation is unavailable right now. Please try again.'
      )
      expect(stopTrack).toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled()
    })

    it('says so when the microphone is not allowed', async () => {
      getUserMedia.mockRejectedValue(
        Object.assign(new Error('denied'), { name: 'NotAllowedError' })
      )
      renderChat()
      openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Dictate' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Allow the microphone in your browser to dictate.'
      )
      // Nothing is streamed without a microphone.
      expect(FakeSocket.last).toBeUndefined()
    })
  })

  describe('panel', () => {
    it('shows the header button only while the chat can be used', () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      const { rerender } = renderChat()
      expect(
        screen.queryByRole('button', { name: 'AI Assistant' })
      ).not.toBeInTheDocument()

      jest.mocked(useAccount).mockReturnValue({ isConnected: true } as any)
      rerender(
        <ChatPanelProvider>
          <AssistantButton />
          <Chat />
        </ChatPanelProvider>
      )
      expect(
        screen.getByRole('button', { name: 'AI Assistant' })
      ).toHaveAttribute('aria-expanded', 'false')
    })

    it('tells a first visitor what it can do, until it is opened', () => {
      const { unmount } = renderChat()
      expect(screen.getByRole('note')).toHaveTextContent(
        'find, buy and download data, or run Compute-to-Data jobs'
      )
      openPanel()
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
      unmount()

      renderChat()
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
    })

    it('lets the first-visit note be dismissed', () => {
      renderChat()
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
      expect(window.localStorage.getItem(INTRO_SEEN_KEY)).toBe('1')
    })

    it('stays out of the publish steps', () => {
      setPath('/publish/[step]')
      renderChat()
      expect(
        screen.queryByRole('button', { name: 'AI Assistant' })
      ).not.toBeInTheDocument()
    })

    it('opens from the header, takes the focus, and gives it back on Escape', () => {
      setSession({ status: 'signedIn', sessionAddress: ADDRESS })
      renderChat()
      const button = screen.getByRole('button', { name: 'AI Assistant' })
      button.focus()
      fireEvent.click(button)

      expect(button).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByLabelText('Message')).toHaveFocus()

      fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Escape' })
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(button).toHaveFocus()
    })

    it('after a mouse click, lets the focus go on close instead of ringing the button', () => {
      setSession({ status: 'signedIn', sessionAddress: ADDRESS })
      renderChat()
      const button = screen.getByRole('button', { name: 'AI Assistant' })
      fireEvent.pointerDown(button)
      button.focus()
      fireEvent.click(button)
      expect(screen.getByLabelText('Message')).toHaveFocus()

      fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Escape' })
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(button).not.toHaveFocus()
      expect(screen.getByLabelText('Message')).not.toHaveFocus()
    })

    it('closes from its own close button', () => {
      renderChat()
      openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(
        screen.getByRole('button', { name: 'AI Assistant' })
      ).toHaveAttribute('aria-expanded', 'false')
    })

    it('opens and closes with the keyboard shortcut', () => {
      renderChat()
      const button = screen.getByRole('button', { name: 'AI Assistant' })
      fireEvent.keyDown(window, { key: '/', ctrlKey: true, metaKey: true })
      expect(button).toHaveAttribute('aria-expanded', 'true')
      fireEvent.keyDown(window, { key: '/', ctrlKey: true, metaKey: true })
      expect(button).toHaveAttribute('aria-expanded', 'false')
    })

    it('can be made wider and narrower', () => {
      renderChat()
      openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Make wider' }))
      fireEvent.click(screen.getByRole('button', { name: 'Make narrower' }))
      expect(
        screen.getByRole('button', { name: 'Make wider' })
      ).toBeInTheDocument()
    })
  })
})

/** The home page's place for the assistant, as Home/index.tsx renders it. */
function HomeSlot({ shown }: { shown: boolean }) {
  const { setInlineHost, setDraft, setSendPending, isChatting } = useChatPanel()
  return (
    <>
      {shown && <div data-testid="home" ref={setInlineHost} />}
      <span data-testid="chatting">{String(isChatting)}</span>
      <button type="button" onClick={() => setDraft('Find soil data')}>
        Fill
      </button>
      <button type="button" onClick={() => setSendPending(true)}>
        Send early
      </button>
    </>
  )
}

function renderOnHome() {
  function Page() {
    const [shown, setShown] = useState(true)
    return (
      <>
        <button type="button" onClick={() => setShown(false)}>
          Leave
        </button>
        <HomeSlot shown={shown} />
      </>
    )
  }
  const tree = () => (
    <ChatPanelProvider>
      <AssistantButton />
      <Page />
      <Chat />
    </ChatPanelProvider>
  )
  const view = render(tree())
  // Renders again after a mock changed, as a new wallet or session state would.
  return { ...view, update: () => view.rerender(tree()) }
}

describe('Chat on the home page', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    fetchMock.mockReset()
    window.localStorage.clear()
    global.fetch = fetchMock
    window.HTMLElement.prototype.scrollIntoView = jest.fn()
    jest.mocked(useAccount).mockReturnValue({ isConnected: true } as any)
    jest
      .mocked(useSwitchChain)
      .mockReturnValue({ switchChain, isPending: false } as any)
    setSession()
    setPath('/')
  })

  it('is drawn in the page, without the panel controls', () => {
    setSession({ status: 'signedIn', sessionAddress: ADDRESS })
    renderOnHome()
    const home = screen.getByTestId('home')
    expect(home).toContainElement(screen.getByLabelText('Message'))
    expect(
      screen.queryByRole('button', { name: 'Close' })
    ).not.toBeInTheDocument()
    // Empty, the conversation is only its message box.
    expect(
      screen.queryByRole('button', { name: 'New chat' })
    ).not.toBeInTheDocument()
  })

  it('keeps what was written and asks to sign in when sending', () => {
    renderOnHome()
    fireEvent.click(screen.getByRole('button', { name: 'Fill' }))
    expect(screen.getByLabelText('Message')).toHaveValue('Find soil data')
    expect(
      screen.queryByRole('button', { name: 'Sign in' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(signIn).toHaveBeenCalled()
    expect(screen.getByLabelText('Message')).toHaveValue('Find soil data')
  })

  it('sends the message written before signing in once signed in', async () => {
    fetchMock.mockResolvedValue(
      streamResponse([{ type: 'text', delta: 'Here' }, { type: 'done' }])
    )
    setSession({ status: 'signedIn', sessionAddress: ADDRESS })
    renderOnHome()
    fireEvent.click(screen.getByRole('button', { name: 'Fill' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send early' }))
    await screen.findByText('Here')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      conversationId: expect.any(String),
      messages: [{ role: 'user', content: 'Find soil data' }]
    })
    expect(screen.getByLabelText('Message')).toHaveValue('')
    expect(screen.getByTestId('chatting')).toHaveTextContent('true')
    expect(screen.getByRole('button', { name: 'New chat' })).toBeEnabled()
  })

  it('goes on in the side panel when the user leaves the page', async () => {
    fetchMock.mockResolvedValue(
      streamResponse([{ type: 'text', delta: 'Here' }, { type: 'done' }])
    )
    setSession({ status: 'signedIn', sessionAddress: ADDRESS })
    renderOnHome()
    sendMessage('hello')
    await screen.findByText('Here')
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
    expect(screen.getByText('Here')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'AI Assistant' })
    ).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('has no header button: the assistant is the page', () => {
    setSession({ status: 'signedIn', sessionAddress: ADDRESS })
    renderOnHome()
    expect(
      screen.queryByRole('button', { name: 'AI Assistant' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
    expect(
      screen.getByRole('button', { name: 'AI Assistant' })
    ).toBeInTheDocument()
  })

  it('takes the shortcut to the message box', () => {
    setSession({ status: 'signedIn', sessionAddress: ADDRESS })
    renderOnHome()
    fireEvent.keyDown(window, { key: '/', ctrlKey: true, metaKey: true })
    expect(screen.getByLabelText('Message')).toHaveFocus()
  })

  describe('without a session', () => {
    const ANONYMOUS_KEY = `chat:${ANONYMOUS_CHAT}`

    beforeEach(() => {
      window.sessionStorage.clear()
      setSession({ anonymousSearch: true })
    })

    it('searches by chat without a wallet, and asks for none', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      fetchMock.mockResolvedValue(
        streamResponse([{ type: 'text', delta: 'Found 3' }, { type: 'done' }])
      )
      renderOnHome()
      // Nothing about wallets until the visitor asks for more than searching.
      expect(screen.queryByText(SIGN_IN_FOR_MORE)).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Connect wallet' })
      ).not.toBeInTheDocument()

      sendMessage('wine datasets')
      await screen.findByText('Found 3')
      expect(screen.queryByText(SIGN_IN_FOR_MORE)).not.toBeInTheDocument()
      expect(fetchMock.mock.calls[0][0]).toBe('/api/chat')
      // Kept in this tab only, and nothing to sign out of.
      expect(window.sessionStorage.getItem(ANONYMOUS_KEY)).toContain(
        'wine datasets'
      )
      expect(window.localStorage.length).toBe(0)
      expect(
        screen.queryByRole('button', { name: 'More options' })
      ).not.toBeInTheDocument()
    })

    it('offers to connect a wallet when the answer asks for it', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'text', delta: 'Let me show you how.' },
          { type: 'narration' },
          { type: 'signIn' },
          { type: 'text', delta: 'Sign in to download it.' },
          { type: 'done' }
        ])
      )
      renderOnHome()
      sendMessage('download the wine dataset')
      await screen.findByText('Sign in to download it.')
      // No market was checked: no empty list of steps.
      expect(screen.queryByText(/Checked the market/)).not.toBeInTheDocument()
      expect(screen.getByText(SIGN_IN_FOR_MORE)).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Connect wallet' })
      ).toBeInTheDocument()
      // Kept with the answer, so it is still there after a reload.
      expect(window.sessionStorage.getItem(ANONYMOUS_KEY)).toContain(
        '"asksToSignIn":true'
      )
    })

    it('offers to sign in once the wallet is connected', async () => {
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'signIn' },
          { type: 'text', delta: 'Sign in to run it.' },
          { type: 'done' }
        ])
      )
      renderOnHome()
      sendMessage('run a job')
      await screen.findByText('Sign in to run it.')
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
      expect(signIn).toHaveBeenCalled()
      expect(screen.getByLabelText('Message')).toBeInTheDocument()
    })

    it('keeps the sign-in button when a later answer forgets to show it', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      fetchMock
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'signIn' },
            { type: 'text', delta: 'Sign in to see your assets.' },
            { type: 'done' }
          ])
        )
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'text', delta: 'I showed you the button.' },
            { type: 'done' }
          ])
        )
      renderOnHome()
      sendMessage('list my assets')
      await screen.findByText('Sign in to see your assets.')
      sendMessage('list my assets')
      await screen.findByText('I showed you the button.')
      expect(screen.getByText(SIGN_IN_FOR_MORE)).toBeInTheDocument()
    })

    it('asks for the signature as soon as the wallet connects', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      fetchMock.mockResolvedValue(
        streamResponse([
          { type: 'signIn' },
          { type: 'text', delta: 'Sign in to see your assets.' },
          { type: 'done' }
        ])
      )
      const { update } = renderOnHome()
      sendMessage('list my assets')
      await screen.findByText('Sign in to see your assets.')
      expect(signIn).not.toHaveBeenCalled()

      // Connected from the header's wallet menu, not from the chat.
      jest.mocked(useAccount).mockReturnValue({ isConnected: true } as any)
      update()
      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
    })

    it('uses the session the wallet already has, with no signature', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      fetchMock
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'signIn' },
            { type: 'text', delta: 'Sign in to see your assets.' },
            { type: 'done' }
          ])
        )
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'text', delta: 'You published 2 assets.' },
            { type: 'done' }
          ])
        )
      const { update } = renderOnHome()
      sendMessage('lista mis assets')
      await screen.findByText('Sign in to see your assets.')

      // Connected from the header: the session is read again first.
      jest.mocked(useAccount).mockReturnValue({ isConnected: true } as any)
      setSession({ anonymousSearch: true, isSessionChecked: false })
      update()
      expect(signIn).not.toHaveBeenCalled()
      setSession({
        status: 'signedIn',
        sessionAddress: ADDRESS,
        anonymousSearch: true
      })
      update()

      expect(
        await screen.findByText('You published 2 assets.')
      ).toBeInTheDocument()
      expect(signIn).not.toHaveBeenCalled()
    })

    it('asks for no signature when the wallet connects with nothing waiting', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      const { update } = renderOnHome()
      jest.mocked(useAccount).mockReturnValue({ isConnected: true } as any)
      update()
      expect(signIn).not.toHaveBeenCalled()
    })

    it('answers the request that asked to sign in once signed in', async () => {
      fetchMock
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'signIn' },
            { type: 'text', delta: 'Sign in to see your assets.' },
            { type: 'done' }
          ])
        )
        .mockResolvedValueOnce(
          streamResponse([
            { type: 'text', delta: 'You published 2 assets.' },
            { type: 'done' }
          ])
        )
      const { update } = renderOnHome()
      sendMessage('lista mis assets')
      await screen.findByText('Sign in to see your assets.')

      setSession({ status: 'signingIn', anonymousSearch: true })
      update()
      setSession({
        status: 'signedIn',
        sessionAddress: ADDRESS,
        anonymousSearch: true
      })
      update()

      expect(
        await screen.findByText('You published 2 assets.')
      ).toBeInTheDocument()
      expect(
        screen.queryByText('Sign in to see your assets.')
      ).not.toBeInTheDocument()
      expect(screen.getAllByText('lista mis assets')).toHaveLength(1)
      const body = JSON.parse(fetchMock.mock.calls[1][1].body)
      expect(body.messages).toEqual([
        { role: 'user', content: 'lista mis assets' }
      ])
    })

    it('goes on in the side panel when the user leaves the page', async () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      fetchMock.mockResolvedValue(
        streamResponse([{ type: 'text', delta: 'Found 3' }, { type: 'done' }])
      )
      renderOnHome()
      sendMessage('wine datasets')
      await screen.findByText('Found 3')
      fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
      expect(screen.getByText('Found 3')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'AI Assistant' })
      ).toHaveAttribute('aria-expanded', 'true')
    })

    it('searches from the side panel on other pages', () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      setPath('/search')
      renderChat()
      openPanel()
      expect(screen.getByText('Find data by chat')).toBeInTheDocument()
      expect(screen.getByLabelText('Message')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Connect wallet' })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Download a free dataset' })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', {
          name: 'Find datasets about soil or crops'
        })
      ).toBeInTheDocument()
    })

    it('goes on as the wallet conversation after signing in', async () => {
      window.sessionStorage.setItem(
        ANONYMOUS_KEY,
        JSON.stringify({
          updatedAt: Date.now(),
          messages: [
            { role: 'user', content: 'wine datasets' },
            { role: 'assistant', content: 'Found 3' }
          ]
        })
      )
      setSession({
        status: 'signedIn',
        sessionAddress: ADDRESS,
        anonymousSearch: true
      })
      renderOnHome()
      expect(await screen.findByText('Found 3')).toBeInTheDocument()
      expect(window.localStorage.getItem(STORAGE_KEY)).toContain('Found 3')
      expect(window.sessionStorage.getItem(ANONYMOUS_KEY)).toBeNull()
    })

    it('needs signing in when the server does not allow it', () => {
      jest.mocked(useAccount).mockReturnValue({ isConnected: false } as any)
      setSession({ anonymousSearch: false })
      renderOnHome()
      expect(screen.queryByLabelText('Message')).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText('AgrospAI Assistant')
      ).not.toBeInTheDocument()
    })
  })
})

describe('suggestionsFor', () => {
  const DID = 'did:ope:abc'

  it('asks about the asset on its page, naming it in the prompt only', () => {
    const [first] = suggestionsFor('/asset/[did]', DID)
    expect(first.label).not.toContain(DID)
    expect(first.prompt).toContain(DID)
  })

  it('has catalogue suggestions on the search page and general ones elsewhere', () => {
    expect(suggestionsFor('/search').map((s) => s.label)).toContain(
      'Find algorithms for satellite images'
    )
    expect(suggestionsFor('/profile').map((s) => s.label)).toContain(
      'Find datasets about soil or crops'
    )
  })

  it('shows on every page that it can act, not only answer', () => {
    for (const [pathname, did] of [
      ['/', undefined],
      ['/search', undefined],
      ['/asset/[did]', DID]
    ]) {
      const prompts = suggestionsFor(pathname, did).map((s) => s.prompt)
      expect(prompts.some((p) => /prepare/i.test(p))).toBe(true)
    }
  })
})

describe('homeSuggestions', () => {
  it('has the same labels with and without a session', () => {
    const labels = (isSearchOnly: boolean) =>
      homeSuggestions(isSearchOnly).map((s) => s.label)
    expect(labels(true)).toEqual(labels(false))
  })

  it('only searches without a session, and prepares with one', () => {
    const [, download] = homeSuggestions(true)
    expect(download.prompt).not.toMatch(/prepare/i)
    expect(homeSuggestions(false)[1].prompt).toMatch(/prepare/i)
  })
})

describe('ContextMeter', () => {
  const user = { role: 'user' as const, content: 'hi' }

  it('shows the share of the budget and the tokens of the last answer', () => {
    render(
      <ContextMeter
        context={{ messages: [user], chars: 12_000, firstSent: 0 }}
        usage={{
          promptTokens: 9800,
          completionTokens: 200,
          contextTokens: 32_768
        }}
      />
    )
    expect(
      screen.getByRole('img', {
        name: 'Memory 25% used. Past 100%, the assistant stops reading the oldest messages. Last answer: 10k of 32.8k tokens.'
      })
    ).toBeInTheDocument()
  })

  it('says when older messages are left out', () => {
    render(
      <ContextMeter
        context={{ messages: [user, user], chars: 47_000, firstSent: 3 }}
      />
    )
    expect(screen.getByTestId('context-meter')).toHaveAccessibleName(
      'Memory full: the assistant reads only the last 2 messages. Start a new chat to begin fresh.'
    )
  })
})
