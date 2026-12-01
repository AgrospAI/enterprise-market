import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from '@oceanprotocol/lib'
import { getAsset } from '@utils/aquarius'
import { useAccount } from 'wagmi'
import Results from './Results'
import { cachePreview, getCachedPreview } from '@shared/FileViewer/previewCache'
import { downloadBlob } from '@shared/FileViewer/FileToolbar'

jest.mock('@shared/FileViewer/FileToolbar', () => ({ downloadBlob: jest.fn() }))

jest.mock('@oceanprotocol/lib', () => ({
  Provider: jest.fn(),
  getErrorMessage: (message: string) => message,
  LoggerInstance: { error: jest.fn() }
}))
jest.mock('@utils/aquarius', () => ({ getAsset: jest.fn() }))
jest.mock('wagmi', () => ({ useAccount: jest.fn() }))
jest.mock('@hooks/useEthersSigner', () => ({
  useEthersSigner: () => ({ signer: true })
}))
jest.mock('@hooks/useCancelToken', () => {
  const token = () => undefined
  return { useCancelToken: () => token }
})
jest.mock('@shared/atoms/Tooltip', () => ({
  __esModule: true,
  default: ({ children }) => children
}))
jest.mock('@shared/FileViewer', () => ({
  __esModule: true,
  default: ({ file, onClose, onDownload }) => (
    <div role="dialog">
      <span>{file.url}</span>
      <button onClick={onClose}>Close viewer</button>
      <button onClick={onDownload}>Download preview</button>
    </div>
  )
}))

const job = {
  jobId: 'job123',
  environment: 'env-abc',
  dateFinished: '100',
  assets: [{ documentId: 'did:test' }],
  results: [{ filename: 'output.csv', filesize: 20, type: 'output' }]
} as unknown as ComputeJobMetaData

describe('compute result previews', () => {
  const signedUrl = jest.fn()
  const originalFetch = global.fetch
  beforeEach(() => {
    jest.clearAllMocks()
    ;(Provider as jest.Mock).mockImplementation(() => ({
      getComputeResultUrl: signedUrl
    }))
    ;(useAccount as jest.Mock).mockReturnValue({ address: '0xowner' })
    ;(getAsset as jest.Mock).mockResolvedValue({
      credentialSubject: {
        services: [{ serviceEndpoint: 'https://provider.test' }]
      }
    })
    signedUrl.mockResolvedValue('https://provider.test/signed-result')
    global.fetch = jest.fn()
  })
  afterEach(() => {
    global.fetch = originalFetch
  })
  it('requests a signed URL with the current signer and composite job ID without downloading', async () => {
    render(<Results job={job} />)
    await waitFor(() => expect(getAsset).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Preview output.csv' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'https://provider.test/signed-result'
    )
    expect(signedUrl).toHaveBeenCalledWith(
      'https://provider.test',
      { signer: true },
      'env-job123',
      0
    )
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close viewer' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('opens the preview when clicking the result name', async () => {
    render(<Results job={job} />)
    await waitFor(() => expect(getAsset).toHaveBeenCalled())
    const preview = screen.getByRole('button', { name: 'Preview output.csv' })
    expect(preview).toHaveTextContent('')
    fireEvent.click(screen.getByRole('button', { name: /RESULTS.*output.csv/ }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([
    ['image.log', 'output', 'Image logs'],
    ['configuration.log', 'output', 'Configuration logs'],
    ['algorithm.log', 'algorithmLog', 'Algorithms logs'],
    ['outputs.zip', 'output', 'Results']
  ])('labels %s as %s', (filename, type, label) => {
    render(
      <Results
        job={
          {
            ...job,
            results: [{ filename, type, filesize: 20 }]
          } as ComputeJobMetaData
        }
      />
    )
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
  })
  it('reauthorizes but reuses a complete cached file when downloading', async () => {
    render(<Results job={job} />)
    await waitFor(() => expect(getAsset).toHaveBeenCalled())
    const key = JSON.stringify([
      '0xowner',
      'https://provider.test',
      'env-job123',
      0
    ])
    cachePreview(key, new Blob(['cached output']))
    fireEvent.click(screen.getByRole('button', { name: 'Download output.csv' }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled())
    expect(signedUrl).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('downloads the full file when only a preview prefix is cached', async () => {
    render(<Results job={job} />)
    await waitFor(() => expect(getAsset).toHaveBeenCalled())
    const key = JSON.stringify([
      '0xowner',
      'https://provider.test',
      'env-job123',
      0
    ])
    cachePreview(key, new Blob(['prefix']), true, 6)
    const full = new Blob(['complete output'])
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, blob: async () => full })
    fireEvent.click(screen.getByRole('button', { name: 'Download output.csv' }))
    await waitFor(() =>
      expect(downloadBlob).toHaveBeenCalledWith(full, 'output.csv')
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(getCachedPreview(key, Number.MAX_SAFE_INTEGER).blob.size).toBe(
      full.size
    )
  })
  it('does not request a preview without a connected account', async () => {
    ;(useAccount as jest.Mock).mockReturnValue({ address: undefined })
    render(<Results job={job} />)
    await waitFor(() => expect(getAsset).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Preview output.csv' }))
    expect(signedUrl).not.toHaveBeenCalled()
  })
})
